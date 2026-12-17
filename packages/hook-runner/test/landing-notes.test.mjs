import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { loadSessionBinding } from "@agents-can-communicate/adapter-sdk";

import { hermeticEnv } from "../../cli/src/git-probe.mjs";
import { noteToolCall, noteTurnStart } from "../src/landing.mjs";
import { oneAtATime } from "../src/landing-lock.mjs";
import { landings, repository } from "./landing-fixture.mjs";

// What happens while ACC notes a worktree: other hooks run, and Git can fail.

// c ended where the note is taken, so ACC asks which sessions are still open: when the note is
// begun, before it reads Git.
async function noteWith(t, whileNoting, { name = "a", cwd, note = noteTurnStart, before = async () => {} } = {}) {
  const fixture = await repository(t);
  const { root, side, hook, turn, state } = fixture;
  const at = cwd?.(side) ?? side[name];
  await turn("c", { cwd: at.startsWith(side.a) ? side.a : side.b });
  await hook("sessionEnd", "c");
  const { accSessionId: sessionId } = await loadSessionBinding({ runtimeDir: root, harnessSessionId: `native-${name}` });
  const { period } = (await state()).sessions[sessionId].turn;
  await before(fixture, sessionId);
  const noted = note({ root, clock: { now: () => new Date().toISOString() }, sessionId, period,
    deadlineAt: Date.now() + 600_000, cwd: at, openSessions: () => whileNoting(fixture, sessionId) });
  return { ...fixture, noted };
}

// At once, so that it fits between two steps of a hook.
const commitNow = cwd => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid",
  "-c", "core.hooksPath=/dev/null", "commit", "-q", "--allow-empty", "-m", "beside a hook"], { cwd, env: hermeticEnv() });

test("a guest that comes while the turn's start is noted counts, also when it left", async t => {
  const { noted, hook, stop, turn, write } = await noteWith(t, async ({ side, hook }) => {
    await hook("beforeTool", "b", { cwd: side.a });
    return [];
  });
  await noted;
  // Its edit comes after the files were listed, so only the mark on the note tells.
  await write("a", "shared.txt", "b's\n");
  await hook("beforeTool", "b");
  assert.equal(await stop("a"), "");
  await turn("a");
  await write("a", "shared.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/);
});

test("what a guest did before it ended is there already when the turn begins", async t => {
  const { noted, side, turn, stop } = await noteWith(t, async ({ hook, write }) => {
    await write("a", "shared.txt", "b's\n");
    await hook("sessionEnd", "b");
    return [];
  }, { before: ({ hook, side }) => hook("beforeTool", "b", { cwd: side.a }) });
  await noted;
  await turn("d", { cwd: side.b });
  assert.equal(await stop("a"), "");
});

test("a peer that begins a turn where it was is still known to work there", async t => {
  let text;
  const { noted } = await noteWith(t, async ({ write, stop }) => {
    await write("a", "shared.txt", "a's\n");
    text = await stop("a");
    return [];
  }, { name: "b" });
  await noted;
  assert.match(text, /Commit your work/);
});

test("a guest that Git places here is seen by a turn that begins before its own note is finished", async t => {
  const { noted, side, hook, turn, write, stop } = await noteWith(t, async fixture => {
    await fixture.turn("a");
    return [];
  }, { name: "b", note: noteToolCall, cwd: side => path.join(side.a, "nested"),
    // Only looks like a checkout, so Git goes on to the worktree around it.
    before: ({ side }) => mkdir(path.join(side.a, "nested", ".git"), { recursive: true }) });
  await noted;
  await turn("d", { cwd: side.b });
  await write("a", "shared.txt", "b's\n");
  await hook("sessionEnd", "b");
  assert.equal(await stop("a"), "");
});

test("two hooks of one session that start together note one after the other", async t => {
  let second, settledMeanwhile;
  const { noted, write, stop } = await noteWith(t, async ({ root, side, state }, sessionId) => {
    // The first one has begun its note and looks for guests when the second one starts.
    second = noteToolCall({ root, sessionId, period: (await state()).sessions[sessionId].turn.period, cwd: side.a,
      clock: { now: () => new Date().toISOString() }, deadlineAt: Date.now() + 600_000, openSessions: () => [] });
    settledMeanwhile = await Promise.race([second.then(() => true, () => true),
      new Promise(resolve => setTimeout(resolve, 1_000, false))]);
    return [];
  }, { note: noteToolCall, before: async ({ root, state }, sessionId) => {
    // The session has not been noted here in this turn yet.
    const now = await state();
    now.sessions[sessionId].turn.worktrees = {};
    await writeFile(path.join(root, "landing", "state.json"), JSON.stringify(now));
  } });
  await noted;
  await second;
  assert.equal(settledMeanwhile, false);
  await write("a", "shared.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/);
});

test("a commit made after a hook failed to move the session is not its own", async t => {
  const fixture = await repository(t);
  const { side, hook, stop, state } = fixture;
  await stillLooking(fixture, place => place.worktree === null, side.b);
  commitNow(side.a);
  await hook("beforeTool", "a", { cwd: side.b });
  await hook("beforeTool", "a");
  assert.equal(await stop("a"), "");
  assert.equal(landings(await state()).length, 0);
});

test("a place Git stalls on, left by a hook that ended early, leaves time to note the new one",
  { skip: process.platform === "win32" && "no named pipes there" }, async t => {
    const { root, side, state } = await repository(t);
    const { accSessionId: sessionId } = await loadSessionBinding({ runtimeDir: root, harnessSessionId: "native-a" });
    // Git waits on its HEAD for as long as it may.
    const stalled = path.join(path.dirname(side.a), "stalled"), gitDir = path.join(stalled, "git");
    await mkdir(path.join(gitDir, "objects"), { recursive: true });
    execFileSync("mkfifo", [path.join(gitDir, "HEAD")]);
    await writeFile(path.join(stalled, ".git"), `gitdir: ${gitDir}\n`);
    const now = await state(), { place, turn: { period } } = now.sessions[sessionId];
    now.sessions[sessionId].place = { ...place, period: null, checkout: stalled, worktree: null, from: place.worktree };
    await writeFile(path.join(root, "landing", "state.json"), JSON.stringify(now));
    await noteToolCall({ root, sessionId, period, cwd: side.b, clock: { now: () => new Date().toISOString() },
      deadlineAt: Date.now() + 15_000, openSessions: () => [] });
    const noted = (await state()).sessions[sessionId].place;
    assert.equal(noted.period, period);
    assert.notEqual(noted.worktree, place.worktree);
  });

test("a turn whose start waited for the session's lock in vain is not judged by the turn before", async t => {
  const { root, side, write, stop, state } = await repository(t);
  const { accSessionId: sessionId } = await loadSessionBinding({ runtimeDir: root, harnessSessionId: "native-a" });
  const note = { root, sessionId, period: (await state()).sessions[sessionId].turn.period, cwd: side.a,
    clock: { now: () => new Date().toISOString() }, openSessions: () => [] };
  // Another hook of the session holds its lock longer than this start may wait.
  await oneAtATime(() => assert.rejects(noteTurnStart({ ...note, deadlineAt: Date.now() + 300 })))({ ...note, deadlineAt: Date.now() + 600_000 });
  await write("a", "shared.txt", "the user's\n");
  assert.equal(await stop("a"), "");
});

test("a commit made while a tool call starts in another directory of the worktree is the session's", async t => {
  const { root, side, stop, state } = await repository(t);
  const { accSessionId: sessionId } = await loadSessionBinding({ runtimeDir: root, harnessSessionId: "native-a" });
  const { period } = (await state()).sessions[sessionId].turn;
  const cwd = path.join(side.a, "nested");
  await mkdir(path.join(cwd, ".git"), { recursive: true });
  let commit = () => {
    commit = () => {};
    commitNow(side.a);
  };
  // The clock is read when this hook has looked for commits and not yet for the place.
  await noteToolCall({ root, sessionId, cwd, period, deadlineAt: Date.now() + 600_000, openSessions: () => [],
    clock: { now: () => { commit(); return new Date().toISOString(); } } });
  assert.equal(await stop("a"), "");
  assert.equal(landings(await state()).length, 1);
});

// A tool call in a directory that only looks like a checkout, seen before its place is sure.
async function stillLooking({ root, side, state }, isSeen, cwd = path.join(side.a, "nested")) {
  const { accSessionId: sessionId } = await loadSessionBinding({ runtimeDir: root, harnessSessionId: "native-a" });
  const note = { root, sessionId, period: (await state()).sessions[sessionId].turn.period,
    deadlineAt: Date.now() + 600_000, openSessions: () => [] };
  if (cwd.endsWith("nested")) await mkdir(path.join(cwd, ".git"), { recursive: true });
  const file = path.join(root, "landing", "state.json");
  await assert.rejects(noteToolCall({ ...note, cwd, clock: { now: () => {
    const { place } = JSON.parse(readFileSync(file, "utf8")).sessions[sessionId];
    if (place.period === null && isSeen(place)) throw new Error("not yet");
    return new Date().toISOString();
  } } }), /not yet/);
  return note;
}

test("a commit made while two hooks look where the session goes is the session's", async t => {
  const fixture = await repository(t);
  const { side, stop, state } = fixture;
  const note = await stillLooking(fixture, place => place.worktree === null);
  let commit = () => {
    commit = () => {};
    commitNow(side.a);
  };
  // The first hook's tool commits when the second has read the state and not yet the log.
  await noteToolCall({ ...note, cwd: side.a, clock: { now: () => { commit(); return new Date().toISOString(); } } });
  assert.equal(await stop("a"), "");
  assert.equal(landings(await state()).length, 1);
});

test("a commit made while the session was away is not its own when two hooks see it return", async t => {
  const fixture = await repository(t);
  const { side, hook, stop, state } = fixture;
  await hook("beforeTool", "a", { cwd: side.b });
  commitNow(side.a);
  await stillLooking(fixture, place => place.worktree !== null);
  await hook("beforeTool", "a");
  assert.equal(await stop("a"), "");
  assert.equal(landings(await state()).length, 0);
});

test("a commit made while a hook looked where the session went is counted where it was", async t => {
  const fixture = await repository(t);
  const { side, hook, stop, state } = fixture;
  await stillLooking(fixture, place => place.worktree === null);
  commitNow(side.a);
  await hook("beforeTool", "a", { cwd: side.b });
  await hook("beforeTool", "a");
  assert.equal(await stop("a"), "");
  assert.equal(landings(await state()).length, 1);
});

test("a hook that starts while another one moves the session waits for it", async t => {
  const { root, side, hook, stop, state } = await repository(t);
  await hook("beforeTool", "b");
  const { accSessionId: sessionId } = await loadSessionBinding({ runtimeDir: root, harnessSessionId: "native-a" });
  const note = { root, sessionId, period: (await state()).sessions[sessionId].turn.period, deadlineAt: Date.now() + 600_000 };
  let back, commit = () => {
    commit = () => {};
    commitNow(side.a);
  };
  // It moves the session to b's worktree. Meanwhile a tool call starts back in a's, and a commit
  // made there by somebody else must not become the session's.
  await noteToolCall({ ...note, cwd: side.b, clock: { now: () => new Date().toISOString() }, openSessions: async () => {
    back = noteToolCall({ ...note, cwd: side.a, openSessions: () => [],
      clock: { now: () => { commit(); return new Date().toISOString(); } } });
    await Promise.race([back, new Promise(resolve => setTimeout(resolve, 1_000))]);
    return [];
  } });
  await back;
  assert.equal(await stop("a"), "");
  assert.equal(landings(await state()).length, 0);
});

test("a worktree whose files Git could not list is not taken for a clean one", async t => {
  const { git, side, hook, turn, write, stop } = await repository(t);
  await write("a", "shared.txt", "the user's\n");
  const index = path.resolve(side.a, await git(side.a, "rev-parse", "--git-path", "index"));
  const kept = await readFile(index);
  await writeFile(index, "no index");
  await turn("a");
  await writeFile(index, kept);
  assert.equal(await stop("a"), "");
  await hook("beforeTool", "a");
  assert.equal(await stop("a"), "");
  await write("a", "other.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/);
});

test("a session that leaves a branch without commits is noted where it comes", async t => {
  const { git, side, hook, turn, write, stop } = await repository(t);
  await turn("c", { cwd: side.b });
  await git(side.b, "checkout", "-q", "--orphan", "empty");
  await hook("beforeTool", "b", { cwd: side.a });
  await write("a", "shared.txt", "b's\n");
  await hook("sessionEnd", "b");
  assert.equal(await stop("a"), "");
});

test("nothing is asked on a note that could not be finished, and the next tool call takes a new one", async t => {
  const { noted, hook, write, stop } = await noteWith(t, async () => { throw new Error("the store did not answer"); });
  await assert.rejects(noted, /did not answer/);
  await write("a", "shared.txt", "perhaps a guest's\n");
  assert.equal(await stop("a"), "");
  await hook("beforeTool", "a");
  assert.equal(await stop("a"), "");
  await write("a", "other.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/);
});
