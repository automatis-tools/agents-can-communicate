import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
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
  // What `acc landing ready` runs, in the agent's shell.
  const say = async (name, { cwd = side[name], native = `native-${name}`, ...options } = {}) => {
    const { service } = await hook("observe", name, { sessionId: native });
    const { accSessionId: session, generation } = await loadSessionBinding({ runtimeDir: root, harnessSessionId: native });
    return runLandingReady({ options: { session, generation, ...options }, context: { paths: { root }, service }, cwd });
  };
  const change = async (name, text, file = "shared.txt") => { await write(name, file, text); return commit(name); };
  return { ...fixture, stop, say, change };
}

const asksAbout = (text, commit) => assert.ok(text.includes(`git merge ${commit} there`), text || "nothing was asked");
// The question a session gets once for two branches that overlap: no commit and no merge is asked for.
const asksIfReady = text => {
  assert.match(text, /If your branch .* is finished, commit it and run `acc landing ready --worktree /);
  assert.doesNotMatch(text, /git merge/);
};
const refused = reasonCode => error => error.details?.reasonCode === reasonCode;

test("without a remote nothing is asked and nothing lands until a session says its branch is ready", { skip: OLD_GIT }, async t => {
  const { change, write, stop, turn, say, state } = await local(t);
  await change("a", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "");
  await change("b", "uno\ntwo\nthree\n");
  await write("b", "other.txt", "not committed\n");
  asksIfReady(await stop("b"));
  assert.equal(await stop("b"), "", "b still works on it");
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
  asksIfReady(await stop("b"));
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

test("two branches that overlap are asked about once, in any number of turns", { skip: OLD_GIT }, async t => {
  const { change, write, stop, turn } = await local(t);
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "", "b changed nothing yet");
  await write("b", "shared.txt", "uno\ntwo\nthree\n");
  asksIfReady(await stop("b"));
  assert.equal(await stop("b"), "");
  for (const text of ["dos\n", "tres\n"]) {
    await turn("b");
    await change("b", text);
    assert.equal(await stop("b"), "", "asked before");
  }
  await turn("a");
  await change("a", "ONE\ntwo\nthree\n");
  asksIfReady(await stop("a"));
  assert.equal(await stop("a"), "");
});

test("branches that change different files are not asked about", async t => {
  const { change, stop } = await local(t);
  await change("a", "a\n", "a.txt");
  assert.equal(await stop("a"), "");
  await change("b", "b\n", "b.txt");
  assert.equal(await stop("b"), "");
});

test("a session that answers the question with the command is asked for the trial in the same turn", { skip: OLD_GIT }, async t => {
  const { change, stop, say } = await local(t);
  const first = await change("a", "ONE\ntwo\nthree\n");
  await say("a");
  assert.equal(await stop("a"), "");
  await change("b", "uno\ntwo\nthree\n");
  asksIfReady(await stop("b"));
  await say("b");
  asksAbout(await stop("b"), first);
});

test("what a session left when it ended counts as finished", { skip: OLD_GIT }, async t => {
  const { change, stop, say, hook } = await local(t);
  const first = await change("a", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "", "a forgot to say it");
  await hook("sessionEnd", "a");
  await change("b", "uno\ntwo\nthree\n");
  asksIfReady(await stop("b"));
  await say("b");
  asksAbout(await stop("b"), first);
});

test("a branch said to be ready is judged where the turn's start could not be measured", { skip: OLD_GIT }, async t => {
  const { root, side, change, stop, say, state } = await local(t);
  // What a hook leaves that ran out of time before Git answered, seen when two sessions start at once.
  const now = await state();
  for (const { turn: running } of Object.values(now.sessions)) {
    for (const place of running.places) Object.assign(place, { start: null, commonDir: null });
  }
  await writeFile(path.join(root, "landing", "state.json"), JSON.stringify(now));
  const first = await change("a", "ONE\ntwo\nthree\n");
  await say("a");
  assert.equal(await stop("a"), "");
  assert.deepEqual(landings(await state()).map(item => [item.commit, item.worktree, item.files]), [[first, side.a, ["shared.txt"]]]);
  await change("b", "uno\ntwo\nthree\n");
  await say("b");
  asksAbout(await stop("b"), first);
});

test("a new session finishes a branch that an earlier one worked on", { skip: OLD_GIT }, async t => {
  const { hook, change, stop, turn, say, state } = await local(t);
  await change("b", "uno\ntwo\nthree\n");
  await hook("sessionEnd", "b");
  await hook("beforeTurn", "b", { sessionId: "native-next" });
  const first = await change("a", "ONE\ntwo\nthree\n");
  await say("a");
  assert.equal(await stop("a"), "", "its branch is taken by a session that still works there");
  await turn("a");
  await say("b", { native: "native-next" });
  asksAbout(await stop("b", { sessionId: "native-next" }), first);
  assert.equal(await stop("b", { sessionId: "native-next" }), "");
  assert.equal(landings(await state()).length, 2);
});

test("a peer's commit that a branch took in is not that branch's own work", { skip: OLD_GIT }, async t => {
  const { git, side, change, stop, say, state } = await local(t);
  const first = await change("a", "a\n", "a.txt");
  await say("a");
  await stop("a");
  await change("b", "b\n", "b.txt");
  await git(side.b, "merge", "-q", "--no-edit", first);
  await say("b");
  assert.equal(await stop("b"), "");
  assert.deepEqual(landings(await state()).at(-1).files.includes("a.txt"), false);
});

test("what is committed after a session ended is not what it left", { skip: OLD_GIT }, async t => {
  const { hook, change, stop, say } = await local(t);
  const first = await change("a", "ONE\ntwo\nthree\n");
  await stop("a");
  await hook("sessionEnd", "a");
  const later = await change("a", "ONE\nTWO\nthree\n");
  await change("b", "uno\ntwo\nthree\n");
  await say("b");
  const text = await stop("b");
  asksAbout(text, first);
  assert.ok(!text.includes(later));
});

test("saying it for a commit that an earlier version landed makes that commit count", { skip: OLD_GIT }, async t => {
  const { root, side, repo, change, stop, turn, say, state } = await local(t);
  const first = await change("a", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "");
  const now = await state(), entry = Object.values(now.sessions).find(item => item.wrote.includes(first));
  entry.landed = [{ commit: first, at: new Date().toISOString(), commits: [first], files: ["shared.txt"], worktree: side.a,
    branch: "refs/heads/side-a", commonDir: path.join(repo, ".git") }];
  await writeFile(path.join(root, "landing", "state.json"), JSON.stringify(now));
  await turn("a");
  await say("a");
  assert.equal(await stop("a"), "");
  assert.deepEqual(landings(await state()).map(item => [item.commit, item.ready]), [[first, true]]);
  await change("b", "uno\ntwo\nthree\n");
  await say("b");
  asksAbout(await stop("b"), first);
});

test("what a branch took from the shared one is not a peer's change", async t => {
  const { repo, git, side, write, commit, change, stop } = await local(t);
  await writeFile(path.join(repo, "shared.txt"), "main\n");
  await git(repo, "commit", "-qam", "main moved");
  await git(side.b, "merge", "-q", "--ff-only", "main");
  await change("b", "b\n", "other.txt");
  assert.equal(await stop("b"), "");
  await write("a", "shared.txt", "ONE\n");
  await commit("a");
  assert.equal(await stop("a"), "");
});

test("a session that began before its peer closed is compared with what the peer left", { skip: OLD_GIT }, async t => {
  const { hook, change, stop, say } = await local(t);
  const first = await change("a", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "");
  await hook("sessionEnd", "b");
  await new Promise(resolve => setTimeout(resolve, 5));
  await hook("beforeTurn", "b", { sessionId: "native-late" });
  await hook("sessionEnd", "a");
  await change("b", "uno\ntwo\nthree\n");
  await say("b", { native: "native-late" });
  asksAbout(await stop("b", { sessionId: "native-late" }), first);
});

test("what a session left after it said ready keeps what it said ready", { skip: OLD_GIT }, async t => {
  const { git, side, hook, write, change, stop, turn, say } = await local(t);
  // The user's commit, which the session says is ready with its branch.
  await hook("turnEnd", "a");
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  await git(side.a, "commit", "-qam", "the user's");
  await turn("a");
  await say("a");
  assert.equal(await stop("a"), "");
  await turn("a");
  const last = await change("a", "more\n", "other.txt");
  assert.equal(await stop("a"), "");
  await hook("sessionEnd", "a");
  await change("b", "uno\ntwo\nthree\n");
  await say("b");
  asksAbout(await stop("b"), last);
});

test("a peer's branch made from this one hides none of its commits", { skip: OLD_GIT }, async t => {
  const { git, side, change, stop, turn, say, state } = await local(t);
  const first = await change("a", "ONE\ntwo\nthree\n");
  await git(side.b, "merge", "-q", "--ff-only", first);
  await change("b", "b\n", "b.txt");
  assert.equal(await stop("b"), "");
  await say("a");
  assert.equal(await stop("a"), "");
  assert.deepEqual(landings(await state()).map(item => [item.commit, item.files]), [[first, ["shared.txt"]]]);
  // Also when the peer says its branch is ready first.
  await turn("b");
  await say("b");
  await stop("b");
  await turn("a");
  const next = await change("a", "ONE\nTWO\nthree\n");
  await say("a");
  await stop("a");
  assert.equal(landings(await state()).some(item => item.commit === next), true);
});

test("a branch renamed after its session ended is still the branch that is said to be ready", { skip: OLD_GIT }, async t => {
  const { git, side, hook, change, stop, say, state } = await local(t);
  // Git takes a name with a no-break space.
  await git(side.b, "branch", "-q", "-m", "side-b", "side\u00a0b");
  const first = await change("b", "uno\ntwo\nthree\n");
  assert.equal(await stop("b"), "");
  await hook("sessionEnd", "b");
  await git(side.b, "branch", "-q", "-m", "side\u00a0b", "renamed");
  // Another branch can take the old name, also at the same commit.
  await git(side.b, "branch", "-q", "side\u00a0b", first);
  await hook("beforeTurn", "b", { sessionId: "native-next" });
  await say("b", { native: "native-next" });
  assert.equal(await stop("b", { sessionId: "native-next" }), "");
  assert.deepEqual(landings(await state()).map(item => [item.commit, item.branch, item.files]),
    [[first, "refs/heads/renamed", ["shared.txt"]]]);
});

test("a peer's merged commit stays the peer's when its branch is gone", { skip: OLD_GIT }, async t => {
  const { repo, git, side, hook, change, stop, say, state } = await local(t);
  const theirs = await change("a", "ONE\ntwo\nthree\n");
  await stop("a");
  await hook("sessionEnd", "a");
  await change("b", "b\n", "b.txt");
  await git(side.b, "merge", "-q", "--no-edit", theirs);
  await git(repo, "worktree", "remove", side.a);
  await git(repo, "branch", "-q", "-D", "side-a");
  await say("b");
  assert.equal(await stop("b"), "");
  assert.deepEqual(landings(await state()).map(item => item.files), [["b.txt"]]);
});

test("a branch moved forward to a peer's draft does not make the draft ready", { skip: OLD_GIT }, async t => {
  const { git, side, change, stop, say, state } = await local(t);
  const draft = await change("a", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "");
  await git(side.b, "merge", "-q", "--ff-only", draft);
  await say("b");
  assert.equal(await stop("b"), "");
  assert.deepEqual(landings(await state()), [], "b made nothing");
});

test("a peer's commit that a branch was moved forward to stays the peer's", { skip: OLD_GIT }, async t => {
  const { git, side, hook, change, stop, say, state } = await local(t);
  const theirs = await change("a", "ONE\ntwo\nthree\n");
  await stop("a");
  await hook("sessionEnd", "a");
  await git(side.b, "merge", "-q", "--ff-only", theirs);
  await change("b", "b\n", "b.txt");
  await say("b");
  assert.equal(await stop("b"), "");
  assert.deepEqual(landings(await state()).map(item => item.files), [["b.txt"]]);
});

test("a peer's commit stays the peer's also when its branch moved back or was copied", { skip: OLD_GIT }, async t => {
  for (const how of ["moved back", "copied"]) {
    await t.test(how, async t => {
      const { git, side, change, stop, say, state } = await local(t);
      const first = await change("a", "ONE\ntwo\nthree\n");
      await change("a", "a\n", "a.txt");
      assert.equal(await stop("a"), "");
      if (how === "moved back") {
        await git(side.a, "reset", "-q", "--hard", first);
        await git(side.b, "merge", "-q", "--ff-only", first);
      } else {
        // The copy takes the log of the branch along, with the names that one had.
        await git(side.a, "branch", "-q", "-m", "side-a", "renamed");
        await git(side.a, "branch", "-q", "-c", "renamed", "copy");
        await git(side.b, "checkout", "-q", "copy");
      }
      await change("b", "b\n", "b.txt");
      await say("b");
      assert.equal(await stop("b"), "");
      assert.deepEqual(landings(await state()).map(item => item.files), [["b.txt"]]);
    });
  }
});

test("a branch a peer makes under an earlier name of this one is the peer's", { skip: OLD_GIT }, async t => {
  const { git, side, change, stop, say, state } = await local(t);
  await git(side.b, "branch", "-q", "-m", "side-b", "renamed");
  await git(side.a, "checkout", "-q", "-b", "side-b");
  const draft = await change("a", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "");
  await git(side.b, "merge", "-q", "--ff-only", draft);
  await say("b");
  assert.equal(await stop("b"), "");
  assert.deepEqual(landings(await state()), [], "b made nothing");
});

test("a branch that takes the name a peer's branch had does not take the peer's commits", { skip: OLD_GIT }, async t => {
  const { git, side, change, stop, say, state } = await local(t);
  const draft = await change("a", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "");
  await git(side.a, "branch", "-q", "-m", "side-a", "draft");
  await git(side.b, "branch", "-q", "-m", "side-b", "side-a");
  await git(side.b, "merge", "-q", "--ff-only", draft);
  await say("b");
  assert.equal(await stop("b"), "");
  assert.deepEqual(landings(await state()), [], "b made nothing");
});

test("what an earlier session rebased on this branch is this branch's, and what it was put on is not", { skip: OLD_GIT }, async t => {
  const { git, side, hook, change, stop, say, state } = await local(t);
  const draft = await change("a", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "");
  await change("b", "b\n", "b.txt");
  await change("b", "c\n", "c.txt");
  await git(side.b, "rebase", "-q", draft);
  assert.equal(await stop("b"), "");
  await hook("sessionEnd", "b");
  await hook("beforeTurn", "b", { sessionId: "native-next" });
  await say("b", { native: "native-next" });
  assert.equal(await stop("b", { sessionId: "native-next" }), "");
  assert.deepEqual(landings(await state()).map(item => [...item.files].sort()), [["b.txt", "c.txt"]]);
});

test("a peer's draft that a rebase kept as a merged side stays the peer's", { skip: OLD_GIT }, async t => {
  const { repo, git, side, hook, change, stop, say, state } = await local(t);
  const draft = await change("a", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "");
  // The draft is made from an older commit than this branch is: a rebase leaves such a side of a merge as it was.
  const newer = () => git(repo, "commit", "-q", "--allow-empty", "-m", "newer");
  await newer();
  await git(side.b, "merge", "-q", "--ff-only", "main");
  await change("b", "b\n", "b.txt");
  await git(side.b, "merge", "-q", "--no-edit", draft);
  assert.equal(await stop("b"), "");
  await hook("sessionEnd", "b");
  await newer();
  await git(side.b, "rebase", "-q", "--rebase-merges", "main");
  await git(side.b, "merge-base", "--is-ancestor", draft, "HEAD");
  await hook("beforeTurn", "b", { sessionId: "native-next" });
  await say("b", { native: "native-next" });
  assert.equal(await stop("b", { sessionId: "native-next" }), "");
  assert.deepEqual(landings(await state()).map(item => item.files), [["b.txt"]]);
});

test("a peer's draft that a rebase passed over stays the peer's", { skip: OLD_GIT }, async t => {
  const { git, side, hook, change, stop, say, state } = await local(t);
  const draft = await change("a", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "");
  await git(side.b, "merge", "-q", "--ff-only", draft);
  await change("b", "b\n", "b.txt");
  await git(side.b, "commit", "-q", "--amend", "-m", "b's own");
  await writeFile(path.join(side.b, "b.txt"), "b\nb\n");
  await git(side.b, "commit", "-q", "-a", "--fixup", "HEAD");
  assert.equal(await stop("b"), "");
  await hook("sessionEnd", "b");
  // Only what comes after the draft is written anew.
  await git(side.b, "-c", "sequence.editor=true", "rebase", "-q", "-i", "--autosquash", "main");
  assert.equal((await git(side.b, "rev-parse", "HEAD~1")).trim(), draft);
  await hook("beforeTurn", "b", { sessionId: "native-next" });
  await say("b", { native: "native-next" });
  assert.equal(await stop("b", { sessionId: "native-next" }), "");
  assert.deepEqual(landings(await state()).map(item => item.files), [["b.txt"]]);
});

test("a peer's draft that was merged in during a rebase stays the peer's", { skip: OLD_GIT }, async t => {
  const { git, side, hook, change, stop, say, state } = await local(t);
  const draft = await change("a", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "");
  await change("b", "b\n", "b.txt");
  assert.equal(await stop("b"), "");
  await hook("sessionEnd", "b");
  await git(side.b, "rebase", "-q", "--exec", `git merge -q --no-ff --no-edit ${draft}`, "main");
  assert.equal(await git(side.b, "rev-parse", "HEAD^2"), draft);
  await hook("beforeTurn", "b", { sessionId: "native-next" });
  await say("b", { native: "native-next" });
  assert.equal(await stop("b", { sessionId: "native-next" }), "");
  assert.deepEqual(landings(await state()).map(item => item.files), [["b.txt"]]);
});

test("what was rebased here counts also when Git dropped what the branch's log had before", { skip: OLD_GIT }, async t => {
  const { repo, git, side, hook, change, stop, say, state } = await local(t);
  await change("b", "b\n", "b.txt");
  await git(repo, "commit", "-q", "--allow-empty", "-m", "newer");
  await git(side.b, "rebase", "-q", "main");
  assert.equal(await stop("b"), "");
  await hook("sessionEnd", "b");
  const log = async () => (await git(side.b, "log", "-g", "--format=%gs", "side-b")).split("\n");
  while ((await log()).length > 1) await git(side.b, "reflog", "delete", "refs/heads/side-b@{1}");
  assert.match((await log())[0], /^rebase/);
  await hook("beforeTurn", "b", { sessionId: "native-next" });
  await say("b", { native: "native-next" });
  assert.equal(await stop("b", { sessionId: "native-next" }), "");
  assert.deepEqual(landings(await state()).map(item => item.files), [["b.txt"]]);
});

test("a session's own commit is its own also where a peer has made the same one", { skip: OLD_GIT }, async t => {
  const { git, gitWith, side, hook, change, stop, say, state } = await local(t);
  const own = await change("b", "uno\ntwo\nthree\n");
  // The same tree, parent, message, names and times make the same commit.
  const [author, committer] = (await git(side.b, "show", "-s", "--format=%ad%n%cd", "--date=raw")).trim().split("\n");
  await writeFile(path.join(side.a, "shared.txt"), "uno\ntwo\nthree\n");
  await git(side.a, "add", "-A");
  const message = (await git(side.b, "show", "-s", "--format=%B")).trim();
  await gitWith({ GIT_COMMITTER_DATE: committer })(side.a, "commit", "-q", "-m", message, "--date", author);
  assert.equal((await git(side.a, "rev-parse", "HEAD")).trim(), own);
  assert.equal(await stop("a"), "");
  await hook("sessionEnd", "a");
  await say("b");
  await stop("b");
  assert.ok(landings(await state()).some(item => item.branch === "refs/heads/side-b" && item.files.includes("shared.txt")));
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
