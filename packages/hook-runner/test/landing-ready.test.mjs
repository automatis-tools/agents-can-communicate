import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { loadSessionBinding } from "@agents-can-communicate/adapter-sdk";

import { runLandingReady } from "../../cli/src/landing-ready.mjs";
import { writeLandingEnabled } from "../../cli/src/landing-settings.mjs";
import { HINT, landingHint } from "../src/landing-hint.mjs";
import { landings, OLD_GIT, repository } from "./landing-fixture.mjs";

// In a repository that shows no push, a branch is finished when its session says so
// (docs/design/2026-12-29-landing-when-ready.md).

async function local(t) {
  const fixture = await repository(t);
  const { hook, root, side, write, commit } = fixture;
  const stop = (name, extra) => fixture.stop(name, { ...extra, finished: false });
  const pairOf = name => loadSessionBinding({ runtimeDir: root, harnessSessionId: `native-${name}` });
  // What `acc landing ready` runs, in the agent's shell.
  const say = async (name, { cwd = side[name], ...options } = {}) => {
    const { service } = await hook("observe", name);
    const { accSessionId: session, generation } = await pairOf(name);
    return runLandingReady({ options: { session, generation, ...options }, context: { paths: { root }, service }, cwd });
  };
  const change = async (name, text, file = "shared.txt") => { await write(name, file, text); return commit(name); };
  return { ...fixture, stop, say, change };
}

const asksAbout = (text, commit) => assert.ok(text.includes(`git merge ${commit} there`), text || "nothing was asked");
const refused = reasonCode => error => error.details?.reasonCode === reasonCode;

test("without a remote nothing is asked and nothing lands until a session says its branch is ready", { skip: OLD_GIT }, async t => {
  const { change, write, stop, turn, say, state } = await local(t);
  await change("a", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "");
  await change("b", "uno\ntwo\nthree\n");
  await write("b", "other.txt", "not committed\n");
  assert.equal(await stop("b"), "", "no commit is asked for and no merge");
  assert.deepEqual(landings(await state()), []);
  await turn("b");
  const { data } = await say("b");
  assert.equal(data.branch, "side-b");
  assert.equal(await stop("b"), "", "a is not finished");
  assert.equal(landings(await state()).length, 1);
});

test("the second session to say it is ready is asked for the trial merge", { skip: OLD_GIT }, async t => {
  const { change, stop, turn, say } = await local(t);
  const first = await change("a", "ONE\ntwo\nthree\n");
  await say("a");
  assert.equal(await stop("a"), "");
  await change("b", "uno\ntwo\nthree\n");
  assert.equal(await stop("b"), "", "b is still working");
  // The person approves the work: this turn writes no commit.
  await turn("b");
  await say("b");
  const text = await stop("b");
  asksAbout(text, first);
  assert.doesNotMatch(text, /pushed already/);
  // What the trial changed is a part of the finished branch, without another word.
  await change("b", "one\ntwo\nthree\nuno\n");
  assert.equal(await stop("b"), "");
  await turn("b");
  await change("b", "uno\ntwo\nthree\n");
  assert.equal(await stop("b"), "", "a new turn is new work");
  await turn("b");
  await say("b");
  asksAbout(await stop("b"), first);
});

test("a session that says it is ready again is compared with who finished since", { skip: OLD_GIT }, async t => {
  const { change, stop, turn, say } = await local(t);
  await change("b", "uno\ntwo\nthree\n");
  await say("b");
  assert.equal(await stop("b"), "");
  await change("a", "ONE\ntwo\nthree\n");
  const first = await change("a", "ONE\nTWO\nthree\n");
  await say("a");
  assert.match(await stop("a"), /git merge/);
  assert.equal(await stop("a"), "", "a declined");
  await turn("b");
  await say("b");
  asksAbout(await stop("b"), first);
});

test("work left uncommitted in a branch that is said to be ready is asked for", async t => {
  const { write, stop, say } = await local(t);
  await write("b", "shared.txt", "uno\n");
  await say("b");
  assert.match(await stop("b"), /Commit your work on your current branch/);
});

test("a session names the worktree of its branch, and only one it worked in", async t => {
  const { repo, base, side, git, hook, turn, say } = await local(t);
  assert.equal((await say("b", { cwd: base, worktree: side.b })).data.worktree, side.b);
  await assert.rejects(say("b", { cwd: base }), refused("landing_no_branch"));
  await assert.rejects(say("b", { worktree: side.a }), refused("landing_place_unnoted"));
  await assert.rejects(say("b", { generation: "generation_other" }), refused("caller_generation_mismatch"));
  await git(side.b, "checkout", "-q", "--detach");
  await assert.rejects(say("b"), refused("landing_no_branch"));
  await git(side.b, "checkout", "-q", "side-b");
  await hook("turnEnd", "b");
  await assert.rejects(say("b"), refused("landing_turn_unnoted"));
  await turn("b");
  const { service } = await hook("observe", "b");
  await writeLandingEnabled(service.store.root, false);
  await assert.rejects(say("b"), refused("landing_off"));
  assert.ok(repo);
});

test("a session is told once how to say it, where Git shows no push", async t => {
  const { repo, base, side, git, hook } = await local(t);
  const hint = (cwd, entry) => landingHint({ entry, cwd, deadlineAt: Date.now() + 60_000 });
  assert.equal(await hint(side.a), HINT);
  assert.equal(await hint(repo), HINT, "the main worktree of a repository with others");
  assert.equal(await hint(base, { whereIn: side.a }), HINT, "a session opened above it that works there");
  assert.equal(await hint(side.a, { hinted: true }), null);
  assert.equal(await hint(base), null, "no repository");
  const alone = path.join(base, "alone");
  await git(base, "init", "-q", alone);
  assert.equal(await hint(alone), null, "one worktree has nothing to merge with");
  await git(repo, "remote", "add", "origin", path.join(base, "gone.git"));
  assert.equal(await hint(side.a), null, "a push says it");
  // What `git clone --single-branch` leaves: a push of another branch updates nothing here.
  await git(repo, "config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/main");
  assert.equal(await hint(side.a), HINT);
  assert.ok(hook);
});

test("the hint comes with the first turn, and again in a new context", async t => {
  const { hook } = await local(t);
  const shown = async () => (await hook("beforeTurn", "a", { echo: true })).stdout.includes(HINT);
  // The fixture's first turns are over.
  assert.equal(await shown(), true);
  assert.equal(await shown(), false);
  await hook("sessionStart", "a");
  assert.equal(await shown(), true, "a compacted or resumed context does not hold it");
});
