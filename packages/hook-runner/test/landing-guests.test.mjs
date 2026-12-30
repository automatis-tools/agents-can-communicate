import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { loadSessionBinding } from "@agents-can-communicate/adapter-sdk";

import { landTurn, noteToolCall, noteTurnStart } from "../src/landing.mjs";
import { OLD_GIT, repository } from "./landing-fixture.mjs";

// One session comes into the worktree another one works in: whose a change is, nothing there tells.

test("what a guest changed is not asked of the session that works there, also after the guest left", { skip: OLD_GIT }, async t => {
  const { git, side, hook, turn, write, commit, stop } = await repository(t);
  await hook("beforeTool", "b", { cwd: side.a });
  await write("a", "shared.txt", "b's\n");
  assert.equal(await stop("a"), "");
  await hook("beforeTool", "b");
  assert.equal(await stop("a"), "", "the guest has left, its change has not");
  await git(side.a, "checkout", "-q", "shared.txt");
  await turn("a");
  await write("a", "shared.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/, "this turn had no guest");
  await commit("a");
  assert.equal(await stop("a"), "");
  // The same for a merge.
  await hook("beforeTool", "a", { cwd: side.b });
  await write("b", "shared.txt", "a's again\n");
  await hook("beforeTool", "a");
  assert.equal(await stop("b"), "");
  await turn("b");
  await write("b", "shared.txt", "b's\n");
  assert.match(await stop("b"), /git merge/);
});

test("a guest that was there before the turn began and left during it counts", async t => {
  const { side, hook, turn, write, stop } = await repository(t);
  for (const [text, leave] of [["one\n", () => hook("beforeTool", "b")], ["two\n", () => turn("b")]]) {
    await hook("beforeTool", "b", { cwd: side.a });
    await turn("a");
    // A command of b that started before still runs.
    await write("a", "shared.txt", text);
    await leave();
    assert.equal(await stop("a"), "");
  }
});

for (const [what, from, act] of [["stayed", "a", fixture => fixture.hook("beforeTool", "b", { cwd: fixture.side.a })],
  ["only ran what it had begun before", "a", async () => {}],
  ["came with a new turn", "b", fixture => fixture.turn("b", { cwd: fixture.side.a })]]) {
  test(`a guest that ${what} and then ended its session counts`, async t => {
    const fixture = await repository(t);
    const { side, hook, turn, write, stop } = fixture;
    await turn("c", { cwd: side.b });
    await hook("beforeTool", "b", { cwd: side[from] });
    await turn("a");
    await act(fixture);
    await write("a", "shared.txt", "b's\n");
    await hook("sessionEnd", "b");
    assert.equal(await stop("a"), "");
    await turn("a");
    await write("a", "shared.txt", "a's\n");
    assert.match(await stop("a"), /Commit your work/, "c works elsewhere");
  });
}

test("a guest counts in a worktree that the session moved to", async t => {
  const { side, hook, turn, write, stop } = await repository(t);
  await turn("c", { cwd: side.a });
  await hook("beforeTool", "a", { cwd: side.b });
  await write("b", "shared.txt", "b's\n");
  await hook("sessionEnd", "b");
  assert.equal(await stop("a", { cwd: side.b }), "");
});

test("a session that ended before the turn began is no guest", async t => {
  const { side, hook, turn, write, stop } = await repository(t);
  await turn("c", { cwd: side.b });
  await hook("beforeTool", "b", { cwd: side.a });
  await hook("sessionEnd", "b");
  await turn("a");
  await write("a", "shared.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/);
});

test("a guest that comes while the end of a turn is decided counts", async t => {
  const { root, side, write, state, ready } = await repository(t);
  const [a, b] = await Promise.all(["a", "b"].map(name => loadSessionBinding({ runtimeDir: root, harnessSessionId: `native-${name}` })
    .then(binding => binding.accSessionId)));
  await write("a", "shared.txt", "a's\n");
  await ready("a");
  const file = path.join(root, "landing", "state.json");
  const end = now => landTurn({ root, deadlineAt: Date.now() + 600_000, sessionId: a, cwd: side.a, canHold: true,
    period: Object.values(sessions)[0].turn.period, openSessions: async () => [{ sessionId: b, checkoutRoot: side.b }], clock: { now } });
  const { sessions } = await state();
  const time = () => new Date().toISOString();
  // The state was read before the clock is, and Git is after it: b's hook runs in between.
  assert.equal(await end(() => {
    const now = JSON.parse(readFileSync(file, "utf8"));
    now.sessions[a].turn.places = now.sessions[a].turn.places.map(place => ({ ...place, visited: true }));
    writeFileSync(file, JSON.stringify(now));
    return time();
  }), null);
  await writeFile(file, JSON.stringify({ landings: 0, sessions }));
  assert.match(await end(time), /Commit your work/);
});

for (const [what, come] of [["a tool call", (hook, cwd) => hook("beforeTool", "b", { cwd })],
  ["a new turn", (hook, cwd) => hook("beforeTurn", "b", { cwd })]]) {
  test(`a guest that comes with ${what} into a directory that only looks like a checkout counts`, async t => {
    const { side, hook, turn, write, stop } = await repository(t);
    const nested = path.join(side.a, "nested");
    await mkdir(path.join(nested, ".git"), { recursive: true });
    await turn("a");
    await come(hook, nested);
    await write("a", "shared.txt", "b's\n");
    await hook("beforeTool", "b");
    assert.equal(await stop("a"), "");
    // It is there already when the next turn begins, and ends without another hook.
    await turn("c", { cwd: side.b });
    await come(hook, nested);
    await turn("a");
    await write("a", "shared.txt", "b's again\n");
    await hook("sessionEnd", "b");
    assert.equal(await stop("a"), "");
  });
}

test("a peer whose new place could not be read still works in its recent places", async t => {
  const { base, root, side, hook, turn, write, stop } = await repository(t);
  const { accSessionId: sessionId } = await loadSessionBinding({ runtimeDir: root, harnessSessionId: "native-b" });
  await hook("beforeTool", "b", { cwd: side.a });
  await noteTurnStart({ root, clock: { now: () => new Date().toISOString() }, sessionId,
    period: "any", deadlineAt: Date.now() + 60_000, cwd: path.join(base, "gone"), openSessions: async () => [] });
  await turn("a");
  await write("a", "shared.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/, "b left, and its own worktree is in this repository");
});

test("a peer is known to be here also when Git did not answer it", async t => {
  const { side, hook, turn, write, stop } = await repository(t);
  const link = path.join(side.a, ".git"), text = await readFile(link, "utf8");
  // Git for Windows hides this file, and a hidden one cannot be opened to be replaced.
  await writeFile(link, "gitdir: gone", { flag: "r+" });
  await turn("b", { cwd: side.a });
  await writeFile(link, text, { flag: "r+" });
  await turn("a");
  await write("a", "shared.txt", "perhaps b's\n");
  assert.equal(await stop("a"), "");
  await hook("beforeTool", "b");
  await turn("a");
  await write("a", "other.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/);
});

test("a new session whose first turn begins in another's worktree is a guest there", async t => {
  const { side, hook, turn, write, commit, stop, state } = await repository(t);
  await turn("a");
  await turn("c", { cwd: side.a });
  await write("a", "shared.txt", "c's\n");
  await commit("a");
  await hook("sessionEnd", "c", { cwd: side.a });
  assert.equal(await stop("a"), "");
  assert.deepEqual(Object.values((await state()).sessions).flatMap(item => item.landed ?? []), []);
});

test("a guest that comes while a turn's start is noted counts", async t => {
  const { root, side, hook, write, stop } = await repository(t);
  const [a, b] = await Promise.all(["a", "b"].map(name => loadSessionBinding({ runtimeDir: root, harnessSessionId: `native-${name}` })
    .then(binding => binding.accSessionId)));
  const { sessions } = JSON.parse(await readFile(path.join(root, "landing", "state.json"), "utf8"));
  // Where the others are is read after this session's state, while b comes in.
  await noteTurnStart({ root, clock: { now: () => new Date().toISOString() }, sessionId: a, cwd: side.a,
    period: sessions[a].turn.period, deadlineAt: Date.now() + 60_000, openSessions: async () => {
      await hook("beforeTool", "b", { cwd: side.a });
      return [{ sessionId: b, checkoutRoot: side.b }];
    } });
  await hook("beforeTool", "b");
  await write("a", "shared.txt", "perhaps b's\n");
  assert.equal(await stop("a"), "");
});

test("a guest that comes to a worktree Git cannot read at that moment still counts", async t => {
  const { side, hook, write, stop } = await repository(t);
  const link = path.join(side.a, ".git"), text = await readFile(link, "utf8");
  await writeFile(link, "gitdir: gone", { flag: "r+" });
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.a, "shared.txt")] });
  await writeFile(link, text, { flag: "r+" });
  await write("a", "shared.txt", "b's\n");
  assert.equal(await stop("a"), "");
});

test("a session of the first version keeps its home, and its turn is visited", async t => {
  const { root, side, hook, state } = await repository(t);
  const file = path.join(root, "landing", "state.json");
  const now = await state();
  const [id, item] = Object.entries(now.sessions).find(([, entry]) => entry.places[0].worktree === side.b);
  now.sessions[id] = { landed: [], wrote: [], since: item.since, at: item.at, where: side.b, writing: [],
    home: { checkout: side.b, commonDir: item.places[0].commonDir },
    turn: { id: null, period: item.turn.period, at: item.turn.at, away: false, requests: [], visited: false,
      start: item.turn.places[0].start } };
  await writeFile(file, JSON.stringify(now));
  await hook("beforeTool", "a", { cwd: side.b });
  const after = (await state()).sessions[id];
  assert.deepEqual(after.home, { checkout: side.b, commonDir: item.places[0].commonDir });
  assert.equal(after.turn.visited, true);
});

test("a turn of the first version is visited before it noted its start", async t => {
  const { root, side, hook, state } = await repository(t);
  const file = path.join(root, "landing", "state.json");
  const now = await state();
  const [id, item] = Object.entries(now.sessions).find(([, entry]) => entry.places[0].worktree === side.b);
  // The shape 0.18.0 writes before Git answered: its turn has no start yet.
  now.sessions[id] = { landed: [], wrote: [], since: item.since, at: item.at, where: side.b, writing: [],
    home: { checkout: side.b, commonDir: item.places[0].commonDir },
    turn: { id: null, period: item.turn.period, at: item.turn.at, away: false, requests: [], visited: false } };
  await writeFile(file, JSON.stringify(now));
  await hook("beforeTool", "a", { cwd: side.b });
  assert.equal((await state()).sessions[id].turn.visited, true);
});

test("a session of the first version in this worktree keeps its work from being asked for", async t => {
  const { root, side, write, stop, state } = await repository(t);
  const file = path.join(root, "landing", "state.json");
  const now = await state();
  const [id, item] = Object.entries(now.sessions).find(([, entry]) => entry.places[0].worktree === side.b);
  // The shape 0.18.0 writes: no worktree of presence, only the directory it was last seen in.
  now.sessions[id] = { landed: [], wrote: [], since: item.since, at: item.at, where: side.a, writing: [],
    home: { checkout: side.b, commonDir: item.places[0].commonDir },
    turn: { id: null, period: item.turn.period, at: item.turn.at, away: false, requests: [], visited: false,
      start: item.turn.places[0].start } };
  await writeFile(file, JSON.stringify(now));
  await write("a", "shared.txt", "both of them\n");
  assert.equal(await stop("a"), "", "the older session works in a's worktree now");
});

test("a place a turn comes to is noted before Git answers, so a guest there meanwhile counts", { skip: process.platform === "win32" && "no fifo" }, async t => {
  const { base, root, side, state } = await repository(t);
  // Git waits for ever on a HEAD that is a pipe nobody writes to.
  const slow = path.join(base, "slow"), gitdir = path.join(base, "slow-git");
  await mkdir(slow);
  for (const dir of ["objects", "refs"]) await mkdir(path.join(gitdir, dir), { recursive: true });
  await writeFile(path.join(slow, ".git"), `gitdir: ${gitdir}\n`);
  await promisify(execFile)("mkfifo", [path.join(gitdir, "HEAD")]);
  const now = await state();
  const id = worktree => Object.entries(now.sessions).find(([, entry]) => entry.places[0].worktree === worktree)[0];
  const call = (sessionId, cwd) => noteToolCall({ root, clock: { now: () => new Date().toISOString() }, sessionId, cwd,
    deadlineAt: Date.now() + 1_500, openSessions: async () => [] })
    // Git does not answer before the deadline, and the hook fails open, as every landing error does.
    .catch(() => {});
  await call(id(side.a), slow);
  await call(id(side.b), slow);
  const place = (await state()).sessions[id(side.a)].turn.places.find(item => item.worktree === slow);
  assert.equal(place?.visited, true, "b came while a's Git was still asked");
  assert.equal(place.start, null, "and it is not judged without a start");
});
