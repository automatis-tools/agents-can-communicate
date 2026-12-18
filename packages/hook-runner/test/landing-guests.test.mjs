import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { loadSessionBinding } from "@agents-can-communicate/adapter-sdk";

import { landTurn, noteTurnStart } from "../src/landing.mjs";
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
  const { root, side, write, state } = await repository(t);
  const [a, b] = await Promise.all(["a", "b"].map(name => loadSessionBinding({ runtimeDir: root, harnessSessionId: `native-${name}` })
    .then(binding => binding.accSessionId)));
  await write("a", "shared.txt", "a's\n");
  const file = path.join(root, "landing", "state.json");
  const end = now => landTurn({ root, deadlineAt: Date.now() + 600_000, sessionId: a, cwd: side.a, canHold: true,
    period: Object.values(sessions)[0].turn.period, openSessions: [{ sessionId: b, checkoutRoot: side.b }], clock: { now } });
  const { sessions } = await state();
  const time = () => new Date().toISOString();
  // The state was read before the clock is, and Git is after it: b's hook runs in between.
  assert.equal(await end(() => {
    const now = JSON.parse(readFileSync(file, "utf8"));
    now.sessions[a].turn.visited = true;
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

test("a peer whose new place could not be read is not said to work where it was opened", async t => {
  const { base, root, side, hook, turn, write, stop } = await repository(t);
  const { accSessionId: sessionId } = await loadSessionBinding({ runtimeDir: root, harnessSessionId: "native-b" });
  await hook("beforeTool", "b", { cwd: side.a });
  await noteTurnStart({ root, clock: { now: () => new Date().toISOString() }, sessionId,
    period: "any", deadlineAt: Date.now() + 60_000, cwd: path.join(base, "gone"), openSessions: async () => [] });
  await turn("a");
  await write("a", "shared.txt", "perhaps b's\n");
  assert.equal(await stop("a"), "");
  await hook("beforeTool", "b");
  await turn("a");
  await write("a", "other.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/, "now it is known to work elsewhere");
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

test("a guest that writes a file here by its path counts, from wherever it runs", async t => {
  const { side, hook, write, stop } = await repository(t);
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.a, "shared.txt")] });
  await write("a", "shared.txt", "b's\n");
  assert.equal(await stop("a"), "");
  await write("b", "shared.txt", "b's own\n");
  assert.equal(await stop("b"), "", "its own turn went away from home");
});

test("a guest already away from home that writes here counts", async t => {
  const { base, side, hook, write, stop } = await repository(t);
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(base, "scratch.txt")] });
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.a, "shared.txt")] });
  await write("a", "shared.txt", "b's\n");
  assert.equal(await stop("a"), "");
});

test("a write through a link to a file not there yet counts where the file will be", { skip: process.platform === "win32" && "links need rights there" }, async t => {
  const { side, hook, write, stop } = await repository(t);
  await symlink(path.join(side.a, "new.txt"), path.join(side.b, "link.txt"));
  await hook("beforeTool", "b", { cwd: side.b, tool: "Write", targets: ["link.txt"] });
  await write("a", "new.txt", "b's\n");
  assert.equal(await stop("a"), "");
});

test("a turn that starts while a guest's write here may still come is visited", async t => {
  const { side, hook, turn, write, stop } = await repository(t);
  await stop("a");
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.a, "shared.txt")] });
  await turn("a");
  await write("a", "shared.txt", "b's, written late\n");
  assert.equal(await stop("a"), "");
  // Its next call writes nowhere else, and the next turn here is judged again.
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.b, "other.txt")] });
  await turn("a");
  await write("a", "other.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/);
});

test("a write through a link whose \"..\" comes after another link counts where the file will be", { skip: process.platform === "win32" && "links need rights there" }, async t => {
  const { side, hook, write, stop } = await repository(t);
  await mkdir(path.join(side.a, "deep"));
  await symlink(path.join(side.a, "deep"), path.join(side.b, "dirlink"));
  // Read by its name, this stays in b; the system follows dirlink first and lands in a.
  await symlink(["dirlink", "..", "new.txt"].join(path.sep), path.join(side.b, "link.txt"));
  await hook("beforeTool", "b", { cwd: side.b, tool: "Write", targets: ["link.txt"] });
  await write("a", "new.txt", "b's\n");
  assert.equal(await stop("a"), "");
});

test("a guest's write is over when its turn ends, also while it stays open", async t => {
  const { side, hook, turn, write, stop } = await repository(t);
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.a, "shared.txt")] });
  await stop("b");
  await turn("a");
  await write("a", "other.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/);
});

test("a late end of an earlier turn leaves what the next turn names to write", async t => {
  const { side, hook, turn, write, stop } = await repository(t);
  await turn("b", { turnId: "second" });
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.a, "shared.txt")], turnId: "second" });
  await stop("b", { turnId: "first" });
  await turn("a");
  await write("a", "shared.txt", "b's, written late\n");
  assert.equal(await stop("a"), "");
});

test("a new file named with other letter case lands in the worktree the system finds", async t => {
  const { side, hook, write, stop } = await repository(t);
  const other = path.join(path.dirname(side.a), path.basename(side.a).toUpperCase());
  if (!existsSync(other)) return t.skip("names differ by case on this file system");
  await hook("beforeTool", "b", { cwd: side.b, tool: "Write", targets: [path.join(other, "new.txt")] });
  await write("a", "new.txt", "b's\n");
  assert.equal(await stop("a"), "");
});

test("a guest's write is over when its turn ends, also a turn whose start was not noted", async t => {
  const { side, hook, turn, write, stop } = await repository(t);
  assert.equal(await stop("b"), "");
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.a, "shared.txt")], turnId: "unnoted" });
  await stop("b", { turnId: "unnoted" });
  await turn("a");
  await write("a", "other.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/);
});

test("a late end of an earlier turn leaves what the next turn names without an id", async t => {
  const { side, hook, turn, write, stop } = await repository(t);
  await turn("b", { turnId: "second" });
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.a, "shared.txt")] });
  await stop("b", { turnId: "first" });
  await turn("a");
  await write("a", "shared.txt", "b's, written late\n");
  assert.equal(await stop("a"), "");
});

test("a write of a turn the user interrupted is over when the next turn begins", async t => {
  const { side, hook, turn, write, stop } = await repository(t);
  await turn("b", { turnId: "first" });
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.a, "shared.txt")], turnId: "first" });
  await turn("b", { turnId: "second" });
  await stop("b", { turnId: "second" });
  await turn("a");
  await write("a", "other.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/);
});

