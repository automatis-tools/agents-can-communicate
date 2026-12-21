import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { writeLandingEnabled } from "../../cli/src/landing-settings.mjs";
import { whereText } from "../src/landing-text.mjs";
import { realDir } from "../src/landing-writes.mjs";
import { repository } from "./landing-fixture.mjs";

// Files a session's tool calls name to write in another session's worktree, and how long they count there.

test("a guest that writes a file here by its path counts, from wherever it runs", async t => {
  const { side, hook, write, stop } = await repository(t);
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.a, "shared.txt")] });
  await write("a", "shared.txt", "b's\n");
  assert.equal(await stop("a"), "");
  await write("b", "shared.txt", "b's own\n");
  assert.ok((await stop("b")).includes(`Commit your work on your current branch ${whereText(side.b)},`),
    "its own place is still judged");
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
  await turn("b", { turnId: "first" });
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.a, "shared.txt")], turnId: "first" });
  await stop("b", { turnId: "first" });
  await turn("a");
  await write("a", "other.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/);
});

test("a write whose turn is not known stays until the guest's next tool call", async t => {
  const { side, hook, turn, write, stop } = await repository(t);
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.a, "shared.txt")] });
  // An end without an id could be a late one of another turn.
  await stop("b");
  await turn("a");
  await write("a", "shared.txt", "b's, written late\n");
  assert.equal(await stop("a"), "");
  await hook("beforeTool", "b", { cwd: side.b, tool: "Read" });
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

test("a write without an id after landing was off belongs to no earlier turn, nor to any end", async t => {
  const { root, side, hook, turn, write, stop } = await repository(t);
  await turn("b", { turnId: "first" });
  await writeLandingEnabled(root, false);
  await writeLandingEnabled(root, true);
  // Turn "second" began while landing was off, so its start is not noted.
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.a, "shared.txt")] });
  // Neither the end of "first" nor that of "second" is known to end it.
  await stop("b", { turnId: "first" });
  await stop("b", { turnId: "second" });
  await turn("a");
  await write("a", "shared.txt", "b's, written late\n");
  assert.equal(await stop("a"), "");
});

test("what an interrupted turn named stays past a start without an id, until the next tool call", async t => {
  const { side, hook, turn, write, stop } = await repository(t);
  await turn("b", { turnId: "first" });
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.a, "shared.txt")], turnId: "first" });
  // The user interrupts it, and the next turn starts without an id: nothing tells which turn ends.
  await turn("b");
  await stop("b", { turnId: "second" });
  await turn("a");
  await write("a", "shared.txt", "b's, written late\n");
  assert.equal(await stop("a"), "");
  await hook("beforeTool", "b", { cwd: side.b, tool: "Read", turnId: "third" });
  await turn("a");
  await write("a", "other.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/);
});

test("a \"..\" after a link in the named place is taken where the link leads", { skip: process.platform === "win32" && "links need rights there, and a Windows target is read by its name" }, async t => {
  const { side, hook, turn, write, stop } = await repository(t);
  await mkdir(path.join(side.a, "deep"));
  await symlink(path.join(side.a, "deep"), path.join(side.b, "dirlink"));
  await turn("b");
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [["dirlink", "..", "shared.txt"].join(path.sep)] });
  await turn("a");
  await write("a", "shared.txt", "b's\n");
  assert.equal(await stop("a"), "");
});

test("on Windows a write target is read by its name alone, and a share is no place", async () => {
  for (const share of ["\\\\attacker\\share\\x.txt", "//attacker/share/x.txt", "\\\\?\\UNC\\attacker\\share\\x.txt",
    "\\\\.\\pipe\\x"]) assert.equal(await realDir("C:\\work\\b", share, "win32"), null, share);
  assert.equal(await realDir("C:\\work\\b", "\\\\?\\C:\\work\\a\\x.txt", "win32"), "C:\\work\\a\\x.txt");
  assert.equal(await realDir("C:\\work\\b", "\\\\.\\C:\\work\\a\\x.txt", "win32"), "C:\\work\\a\\x.txt");
  // Nothing is opened on the way, so a name before ".." is taken as it is written.
  assert.equal(await realDir("C:\\work\\b", "link\\..\\x.txt", "win32"), "C:\\work\\b\\x.txt");
});

test("a start without an id leaves a write noted before it", async t => {
  const { side, hook, turn, write, stop } = await repository(t);
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.a, "shared.txt")], turnId: "next" });
  await turn("b");
  // A late end of an earlier turn does not end "next".
  await stop("b", { turnId: "first" });
  await turn("a");
  await write("a", "shared.txt", "b's, written late\n");
  assert.equal(await stop("a"), "");
});

test("a write without an id is no earlier turn's, also when its own turn's start was missed", async t => {
  const { side, hook, turn, write, stop } = await repository(t);
  await turn("b", { turnId: "first" });
  // The start of the next turn is missed; its call names no turn.
  await hook("beforeTool", "b", { cwd: side.b, tool: "Edit", targets: [path.join(side.a, "shared.txt")] });
  await stop("b", { turnId: "first" });
  await turn("a");
  await write("a", "shared.txt", "b's, written late\n");
  assert.equal(await stop("a"), "");
});

test("a write to a place that is nobody's home leaves the turn judged", async t => {
  const { base, side, hook, turn, write, stop } = await repository(t);
  await turn("a");
  await hook("beforeTool", "a", { cwd: side.a, tool: "Bash", targets: [path.join(base, "scratch", "notes.txt")] });
  await write("a", "shared.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/);
});

test("a command run from a place apart from every home leaves the turn judged, as a write there does", async t => {
  const { base, side, hook, turn, write, stop } = await repository(t);
  await mkdir(path.join(base, "scratch"));
  await turn("a");
  await hook("beforeTool", "a", { cwd: path.join(base, "scratch"), tool: "Bash" });
  await hook("beforeTool", "a", { cwd: side.a, tool: "Edit", targets: [path.join(side.a, "shared.txt")] });
  await write("a", "shared.txt", "a's\n");
  assert.match(await stop("a"), /Commit your work/);
});

