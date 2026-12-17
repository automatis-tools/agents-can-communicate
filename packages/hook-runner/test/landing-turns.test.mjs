import assert from "node:assert/strict";
import test from "node:test";

import { writeLandingEnabled } from "../../cli/src/landing-settings.mjs";
import { landings, repository } from "./landing-fixture.mjs";

// Which turn a noted start belongs to: that turn's work is the session's, and nothing else is.

test("a message that joins the running turn leaves what the turn did before it the session's", async t => {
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
  const { turn, write, commit, stop, state } = await repository(t);
  await turn("a", { turnId: "first" });
  await write("a", "shared.txt", "ONE\n");
  await turn("a", { turnId: "second" });
  assert.equal(await stop("a", { turnId: "second" }), "", "the user can have changed the file since");
  await turn("a", { turnId: "third" });
  const own = await commit("a");
  await turn("a", { turnId: "third" });
  await turn("a", { turnId: "fourth" });
  assert.equal(await stop("a", { turnId: "fourth" }), "");
  assert.deepEqual(landings(await state()).map(item => item.commits), [[own]], "noted when the message joined the third turn");
});

test("a turn whose start or end came without an id is judged by its start", async t => {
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
    const { root, hook, side, turn, write, commit, stop, state } = await repository(t);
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
  await write("a", "other.txt", "changed\n");
  assert.match(await stop("a", { turnId: "first" }), /Commit your work/, "what it does from here on is");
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

test("where a peer was before landing was off does not say it is elsewhere now", async t => {
  const { root, hook, turn, write, stop } = await repository(t);
  await writeLandingEnabled(root, false);
  await writeLandingEnabled(root, true);
  await turn("a");
  await write("a", "shared.txt", "perhaps b's\n");
  assert.equal(await stop("a"), "");
  // A tool call is enough, in the worktree b was in all the time.
  await hook("beforeTool", "b");
  assert.match(await stop("a"), /Commit your work/);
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
