import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { loadSessionBinding } from "@agents-can-communicate/adapter-sdk";

import { writeLandingEnabled } from "../../cli/src/landing-settings.mjs";
import { landTurn } from "../src/landing.mjs";
import { OLD_GIT, landings, repository } from "./landing-fixture.mjs";

// Which turn a noted start belongs to: that turn's work is the session's, and nothing else is.

test("a message that joins the running turn leaves what the turn did before it the session's", { skip: OLD_GIT }, async t => {
  const { side, git, turn, write, stop } = await repository(t);
  await turn("a", { turnId: "first" });
  await write("a", "shared.txt", "ONE\n");
  await turn("a", { turnId: "first" });
  assert.match(await stop("a", { turnId: "first" }), /Commit your work/);
  // The last call of the turn commits, so no tool call comes after it to note that.
  await git(side.a, "commit", "-q", "-a", "-m", "work");
  await turn("a", { turnId: "first" });
  assert.equal(await stop("a", { turnId: "first" }), "");
  await write("b", "shared.txt", "uno\n");
  assert.match(await stop("b"), /git merge/);
});

test("a message after an interrupted turn starts a new one", async t => {
  const { turn, write, commit, stop, state } = await repository(t, { pushes: true });
  await turn("a", { turnId: "first" });
  await write("a", "shared.txt", "ONE\n");
  await turn("a", { turnId: "second" });
  assert.equal(await stop("a", { turnId: "second" }), "", "the user can have changed the file since");
  await turn("a", { turnId: "third" });
  await commit("a");
  await turn("a", { turnId: "third" });
  await turn("a", { turnId: "fourth" });
  assert.equal(await stop("a", { turnId: "fourth" }), "");
  assert.deepEqual(landings(await state()), [], "the third turn ended without its hook");
  await turn("a", { turnId: "fifth" });
  await write("a", "other.txt", "a's\n");
  const next = await commit("a");
  assert.equal(await stop("a", { turnId: "fifth" }), "");
  assert.deepEqual(landings(await state()).map(item => item.commits), [[next]]);
});

test("a turn whose start or end came without an id is judged by its start", { skip: OLD_GIT }, async t => {
  const { turn, write, commit, stop, state } = await repository(t);
  await turn("a");
  await write("a", "shared.txt", "ONE\n");
  const own = await commit("a");
  assert.equal(await stop("a", { turnId: "first" }), "");
  assert.deepEqual(landings(await state()).map(item => item.commits), [[own]]);
  await turn("b", { turnId: "first" });
  await write("b", "shared.txt", "uno\n");
  assert.match(await stop("b"), /git merge/);
});

// Landing is off when the second turn begins, so no hook notes its start.
for (const [first, second] of [["first", "second"], [undefined, "second"], ["first", undefined], [undefined, undefined]]) {
  test(`a turn that began with landing off is not judged by the turn before it (ids: ${first}, ${second})`, async t => {
    const { root, hook, side, turn, write, commit, stop, state } = await repository(t, { pushes: true });
    await turn("a", { turnId: first });
    assert.equal(await stop("a", { turnId: "first" }), "");
    await writeLandingEnabled(root, false);
    await write("a", "shared.txt", "the user's\n");
    await hook("beforeTurn", "a", { turnId: second });
    await writeLandingEnabled(root, true);
    assert.equal(await stop("a", { turnId: second }), "", "the file is not this turn's work");
    await commit("a");
    await hook("beforeTool", "a", { cwd: side.a, turnId: second });
    assert.equal(await stop("a", { turnId: second }), "");
    assert.ok(Object.values((await state()).sessions).every(item => item.wrote.length === 0), "nor is the commit");
    assert.deepEqual(landings(await state()), []);
  });
}

test("a message cannot join a turn from before landing was off", async t => {
  const { root, turn, write, stop } = await repository(t);
  await turn("a", { turnId: "first" });
  await writeLandingEnabled(root, false);
  await write("a", "shared.txt", "ONE\n");
  await writeLandingEnabled(root, true);
  await turn("b");
  await turn("a", { turnId: "first" });
  assert.equal(await stop("a", { turnId: "first" }), "", "what happened meanwhile is not known to be the session's");
  await turn("a", { turnId: "second" });
  await write("a", "other.txt", "changed\n");
  assert.match(await stop("a", { turnId: "second" }), /Commit your work/, "what it does from here on is");
});

test("a turn whose start no hook noted is not judged by the turn before it", async t => {
  const { turn, write, stop } = await repository(t);
  await turn("a", { turnId: "first" });
  assert.equal(await stop("a", { turnId: "first" }), "");
  await write("a", "shared.txt", "the user's\n");
  assert.equal(await stop("a", { turnId: "second" }), "");
});

test("a peer that moved here after landing was turned on again is seen here", async t => {
  const { root, side, hook, turn, write, stop } = await repository(t);
  await writeLandingEnabled(root, false);
  await writeLandingEnabled(root, true);
  await turn("a");
  // b's turn began before that, so nothing is known to be its own work; where it is, is known.
  await hook("beforeTool", "b", { cwd: side.a });
  await write("a", "shared.txt", "b's\n");
  assert.equal(await stop("a"), "");
  await hook("beforeTool", "b", { cwd: side.b });
  await turn("a");
  await write("a", "other.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/, "b works elsewhere again");
});

test("a peer last seen here before landing was off may still be here", async t => {
  const { root, side, turn, hook, write, stop } = await repository(t);
  await hook("beforeTool", "b", { cwd: side.a });
  await turn("c", { cwd: side.b });
  await writeLandingEnabled(root, false);
  await writeLandingEnabled(root, true);
  await turn("a");
  await turn("c", { cwd: side.b });
  await write("a", "shared.txt", "perhaps b's\n");
  assert.equal(await stop("a"), "");
});

test("turning on what is on keeps the running turn", async t => {
  const { root, turn, write, stop } = await repository(t);
  await turn("a", { turnId: "first" });
  await write("a", "shared.txt", "ONE\n");
  await writeLandingEnabled(root, true);
  assert.match(await stop("a", { turnId: "first" }), /Commit your work/);
});

test("an end after a turn that was allowed to end is not judged by that turn", async t => {
  const { write, commit, stop, state } = await repository(t);
  await write("a", "other.txt", "a's\n");
  const own = await commit("a");
  assert.equal(await stop("a"), "");
  // The next turn's start was missed, and the user committed meanwhile.
  await write("a", "shared.txt", "the user's\n");
  await commit("a");
  assert.equal(await stop("a"), "");
  assert.deepEqual(landings(await state()).map(item => item.commits), [[own]]);
});

test("a turn is not held after landing was turned off while its end was decided", async t => {
  const { root, side, write, state, ready } = await repository(t);
  const { accSessionId: a } = await loadSessionBinding({ runtimeDir: root, harnessSessionId: "native-a" });
  const { accSessionId: b } = await loadSessionBinding({ runtimeDir: root, harnessSessionId: "native-b" });
  const period = (await state()).sessions[a].turn.period, settings = path.join(root, "landing", "settings.json");
  await write("a", "shared.txt", "ONE\n");
  await ready("a");
  const end = now => landTurn({ root, deadlineAt: Date.now() + 600_000, sessionId: a, cwd: side.a, canHold: true,
    period, openSessions: async () => [{ sessionId: b, checkoutRoot: side.b }], clock: { now } });
  const on = readFileSync(settings, "utf8");
  // Git was read with landing on; it goes off before the decision is written.
  assert.equal(await end(() => {
    writeFileSync(settings, JSON.stringify({ enabled: false }));
    return new Date().toISOString();
  }), null);
  writeFileSync(settings, on);
  assert.match(await end(() => new Date().toISOString()), /Commit your work/);
});

test("an end looked at again after the next turn began leaves that turn alone", async t => {
  const { root, side, write, state, ready } = await repository(t);
  const { accSessionId: a } = await loadSessionBinding({ runtimeDir: root, harnessSessionId: "native-a" });
  const { accSessionId: b } = await loadSessionBinding({ runtimeDir: root, harnessSessionId: "native-b" });
  const period = (await state()).sessions[a].turn.period, file = path.join(root, "landing", "state.json");
  await write("a", "shared.txt", "ONE\n");
  await ready("a");
  let next = null;
  // While the end of this turn is decided, a hook without an id starts the next turn.
  const text = await landTurn({ root, deadlineAt: Date.now() + 600_000, sessionId: a, cwd: side.a, canHold: true,
    period, openSessions: async () => [{ sessionId: b, checkoutRoot: side.b }], clock: { now: () => {
      if (next === null) {
        const saved = JSON.parse(readFileSync(file, "utf8"));
        next = { ...saved.sessions[a].turn, at: new Date(Date.now() + 1000).toISOString(), requests: [] };
        saved.sessions[a].turn = next;
        writeFileSync(file, JSON.stringify(saved));
      }
      return new Date().toISOString();
    } } });
  assert.equal(text, null);
  assert.deepEqual((await state()).sessions[a].turn, next, "the next turn keeps where it began");
});

test("a turn of an earlier time is not judged after the choice was removed", async t => {
  const { root, turn, write, stop } = await repository(t);
  await turn("a");
  await write("a", "shared.txt", "ONE\n");
  await writeLandingEnabled(root, false);
  // Removed by hand: landing is on again, as a time of its own.
  rmSync(path.join(root, "landing", "settings.json"));
  assert.equal(await stop("a"), "");
  await turn("a");
  await write("a", "shared.txt", "TWO\n");
  assert.match(await stop("a"), /Commit your work/);
});

test("a hook goes on as it would without landing where landing cannot start", {
  skip: (process.platform === "win32" || process.getuid?.() === 0) && "modes are not enforced here" }, async t => {
  const { root, hook } = await repository(t);
  const dir = path.join(root, "landing");
  rmSync(path.join(dir, "settings.json"));
  chmodSync(dir, 0o500);
  // Given back before the fixture is removed.
  try {
    for (const kind of ["beforeTurn", "beforeTool", "turnEnd"]) {
      const result = await hook(kind, "a");
      assert.equal(result.failed, undefined, `${kind}: ${result.reason}`);
    }
  } finally { chmodSync(dir, 0o700); }
  assert.equal(existsSync(path.join(dir, "settings.json")), false);
});

test("an end that is not judged asks nobody who else is open", async t => {
  const { root, side, git, write, state } = await repository(t);
  const { accSessionId } = await loadSessionBinding({ runtimeDir: root, harnessSessionId: "native-a" });
  const { period } = (await state()).sessions[accSessionId].turn;
  await write("a", "shared.txt", "ONE\n");
  await git(side.a, "checkout", "-q", "--detach");
  let asked = 0;
  assert.equal(await landTurn({ root, deadlineAt: Date.now() + 600_000, sessionId: accSessionId, cwd: side.a, canHold: true,
    period, openSessions: async () => { asked += 1; return []; }, clock: { now: () => new Date().toISOString() } }), null);
  assert.equal(asked, 0);
});

