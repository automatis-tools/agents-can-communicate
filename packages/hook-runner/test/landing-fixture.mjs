import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { loadSessionBinding } from "@agents-can-communicate/adapter-sdk";

import { writeLandingEnabled } from "../../cli/src/landing-settings.mjs";
import { hermeticEnv } from "../../cli/src/git-probe.mjs";
import { markReady } from "../../cli/src/landing-ready.mjs";
import { runHook } from "../src/runner.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

// Real worktrees and real Git: whether two branches merge is Git's answer, and a
// stub would only repeat what this file already believes.
const run = promisify(execFile);
// Git before 2.44 is asked for no merge (landing-old-git.test.mjs), so a test that expects one skips there.
export const OLD_GIT = await run("git", ["--no-lazy-fetch", "version"]).then(() => false, () => "Git before 2.44 asks for no merge");
const platform = `${process.platform}-${process.arch}`;
const none = { stdout: "", stderr: "", exitCode: 0 };
const adapter = (holds, echo) => ({
  id: "cont",
  client: { command: "cont", certificationName: "cont", versionArgs: ["--version"] },
  capabilities: {}, certification: { evidence: [] },
  normalizeHook: payload => payload,
  // What a turn's start tells the model is looked at only where a test asks for it.
  injectOutcome: text => echo ? { ...none, stdout: text } : none,
  renderContext: () => "",
  ...(holds ? { holdTurnOutcome: ({ reason }) => ({ ...none, stdout: reason }) } : {}),
});

const turnOf = async (root, sessionId) =>
  JSON.parse(await readFile(path.join(root, "landing", "state.json"), "utf8")).sessions[sessionId]?.turn;

export const landings = state => Object.values(state.sessions).flatMap(item => item.landed);

// With `pushes`, a turn's end finds the session's branches pushed and nothing is said: ACC then judges only the
// commits it knows to be the session's. Otherwise the session says that its branches are ready.
export async function repository(t, { on = true, pushes = false } = {}) {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "acc-landing-")));
  const dataHome = await realpath(await mkdtemp(path.join(tmpdir(), "acc-landing-data-")));
  t.after(() => Promise.all([removeFixture(base), removeFixture(dataHome)]));
  const gitWith = env => (cwd, ...args) => run("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid",
    "-c", "core.hooksPath=/dev/null", "-c", "core.autocrlf=false", ...args], { cwd, env: { ...hermeticEnv(), ...env } })
    .then(result => result.stdout.trim());
  const git = gitWith({});
  const repo = path.join(base, "repo");
  await mkdir(repo);
  await git(repo, "init", "-q", "-b", "main");
  await writeFile(path.join(repo, "shared.txt"), "one\ntwo\nthree\n");
  await writeFile(path.join(repo, "other.txt"), "other\n");
  await git(repo, "add", "-A");
  await git(repo, "commit", "-q", "-m", "base");
  if (pushes) {
    await git(repo, "config", "remote.origin.url", path.join(base, "origin.git"));
    await git(repo, "config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
  }
  const side = {};
  for (const name of ["a", "b"]) {
    side[name] = path.join(base, name);
    await git(repo, "worktree", "add", "-q", "-b", `side-${name}`, side[name]);
  }
  const hook = (kind, name, { holds = true, echo = false, ...extra } = {}) => runHook({ adapterId: "cont",
    payload: { kind, sessionId: `native-${name}`, cwd: side[name] ?? repo, model: null, parentSessionId: null,
      tool: null, targets: [], ...extra },
    adapters: { cont: adapter(holds, echo) }, dataHome, readProcessTable: async () => new Map(),
    probeClientVersion: async () => "1.0.0", platform, budgetMs: 600_000 });
  const started = await hook("sessionStart", "a");
  const root = started.service.store.root;
  // Landing is on until someone turns it off, so a repository that keeps it on chooses nothing.
  if (!on) await writeLandingEnabled(root, false);
  const turn = async (name, extra) => {
    const begun = await hook("beforeTurn", name, extra);
    assert.equal(begun.failed, undefined, begun.reason);
    // The client goes on without a note, so a test has to look for it.
    if (on) {
      const binding = await loadSessionBinding({ runtimeDir: begun.service.store.root, harnessSessionId: `native-${name}` });
      assert.ok(await turnOf(begun.service.store.root, binding.accSessionId), "the turn's start was noted");
    }
  };
  await turn("a");
  await turn("b");
  const write = (name, file, text) => writeFile(path.join(side[name], file), text);
  const commit = async (name, message = "work") => {
    await git(side[name], "add", "-A");
    await git(side[name], "commit", "-q", "-m", message);
    return git(side[name], "rev-parse", "HEAD");
  };
  // The session says its branches are finished, as `acc landing ready` does: nothing is judged without it.
  const ready = async (name, cwd = side[name] ?? repo) => {
    const { service } = await hook("observe", name, { cwd });
    const own = service.store.root;
    const binding = await loadSessionBinding({ runtimeDir: own, harnessSessionId: `native-${name}` });
    if (binding === null) return;
    const sessionId = binding.accSessionId;
    for (const place of (await turnOf(own, sessionId))?.places ?? []) {
      const branch = await git(place.worktree, "symbolic-ref", "HEAD").catch(() => null);
      // What a push leaves in the clone.
      if (pushes && branch !== null) await git(place.worktree, "update-ref", branch.replace("refs/heads/", "refs/remotes/origin/"), "HEAD");
      else if (branch !== null) await markReady(own, { sessionId, worktree: place.worktree, branch }).catch(() => {});
    }
  };
  const stop = async (name, { finished = true, ...extra } = {}) => {
    if (finished && on) await ready(name, extra.cwd);
    const ended = await hook("turnEnd", name, extra);
    assert.equal(ended.failed, undefined, ended.reason);
    return ended.stdout;
  };
  const finish = async name => {
    const { service } = await hook("sessionStart", name);
    const binding = await loadSessionBinding({ runtimeDir: root, harnessSessionId: `native-${name}` });
    await service.finishSession({ sessionId: binding.accSessionId, generation: binding.generation,
      clientMessageId: `finish_${name}`, toParticipantId: undefined, goal: "work", status: "complete", completed: [], remaining: [], blockers: [] });
  };
  const state = async () => JSON.parse(await readFile(path.join(root, "landing", "state.json"), "utf8"));
  return { base, repo, side, git, gitWith, hook, turn, write, commit, finish, ready, stop, state, root };
}
