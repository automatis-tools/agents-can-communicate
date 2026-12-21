import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { OLD_GIT, repository } from "./landing-fixture.mjs";

// A trial merge runs in a worktree of its own: what the session leaves in its worktree keeps none out.

/** a lands `files` beside an overlapping shared.txt; b commits its own shared.txt alone. */
async function overlapWith(t, files, before = async () => {}) {
  const fixture = await repository(t);
  const { side, git, turn, write, commit, stop } = fixture;
  await write("a", "shared.txt", "ONE\n");
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(side.a, file)), { recursive: true });
    await write("a", file, text);
  }
  const landed = await commit("a");
  await stop("a");
  await before(fixture);
  await turn("b");
  await write("b", "shared.txt", "uno\n");
  await git(side.b, "commit", "-q", "-m", "work", "--", "shared.txt");
  return { ...fixture, landed, ended: await stop("b") };
}

test("a file left from before the turn where the peer's commit puts one keeps no trial out", { skip: OLD_GIT }, async t => {
  const { side, git, turn, write, commit, stop } = await repository(t);
  await write("a", "shared.txt", "ONE\n");
  await write("a", "local.txt", "a's\n");
  const landed = await commit("a");
  await stop("a");
  // The user's own file, there before b's turn began; b commits only its task.
  await write("b", "local.txt", "the user's\n");
  await turn("b");
  await write("b", "shared.txt", "uno\n");
  await git(side.b, "commit", "-q", "-m", "work", "--", "shared.txt");
  assert.ok((await stop("b")).includes(`git merge ${landed} there`));
});

test("a file the user staged before the turn keeps no trial out", { skip: OLD_GIT }, async t => {
  const { landed, ended } = await overlapWith(t, {}, async ({ side, git, write }) => {
    await write("b", "notes.txt", "staged\n");
    await git(side.b, "add", "notes.txt");
  });
  assert.ok(ended.includes(`git merge ${landed} there`));
});

test("a file left where the merge puts a directory keeps no trial out", { skip: OLD_GIT }, async t => {
  const { landed, ended } = await overlapWith(t, { "local/settings.txt": "a's\n" },
    async ({ write }) => write("b", "local", "the user's\n"));
  assert.ok(ended.includes(`git merge ${landed} there`));
});

test("a file left in a directory where the merge puts a file keeps no trial out", { skip: OLD_GIT }, async t => {
  const { landed, ended } = await overlapWith(t, { notes: "a's\n" }, async ({ side, write }) => {
    await mkdir(path.join(side.b, "notes"));
    await write("b", path.join("notes", "today.txt"), "the user's\n");
  });
  assert.ok(ended.includes(`git merge ${landed} there`));
});

test("a file both branches already agree on does not keep the merge out", { skip: OLD_GIT }, async t => {
  const { landed, ended } = await overlapWith(t, { "local.txt": "both\n" }, async ({ side, git, write }) => {
    await write("b", "local.txt", "both\n");
    await git(side.b, "add", "local.txt");
    await git(side.b, "commit", "-q", "-m", "the same file");
    await write("b", "local.txt", "the user's edit\n");
  });
  assert.match(ended, new RegExp(`git merge ${landed}`));
});

test("a peer without a common ancestor is passed over, and the next one is offered", { skip: OLD_GIT }, async t => {
  const { base, repo, side, git, turn, write, commit, stop } = await repository(t);
  side.c = path.join(base, "c");
  await git(repo, "worktree", "add", "-q", "-b", "side-c", side.c);
  await turn("c");
  await git(side.c, "checkout", "-q", "--orphan", "fresh-c");
  await write("c", "shared.txt", "c's\n");
  await commit("c");
  await stop("c");
  await write("a", "shared.txt", "ONE\n");
  const landed = await commit("a");
  await stop("a");
  await write("b", "shared.txt", "uno\n");
  await commit("b");
  assert.match(await stop("b"), new RegExp(`git merge ${landed}`));
});

test("a diff order file the repository names is not opened", { skip: OLD_GIT }, async t => {
  const { repo, git, write, commit, stop } = await repository(t);
  await write("a", "shared.txt", "ONE\n");
  const landed = await commit("a");
  await stop("a");
  await write("b", "shared.txt", "uno\n");
  await commit("b");
  // Git fails a diff whose order file cannot be read, so landing would read nothing.
  await git(repo, "config", "diff.orderFile", path.join(repo, "missing", "order"));
  assert.match(await stop("b"), new RegExp(`git merge ${landed}`));
});

test("a user's edit that only became staged during the turn is not the turn's work", { skip: OLD_GIT }, async t => {
  const { side, git, turn, write, stop } = await repository(t);
  await write("b", "other.txt", "the user's edit\n");
  await turn("b");
  // Staged from elsewhere: the file and its time are as they were.
  await git(side.b, "add", "other.txt");
  assert.equal(await stop("b"), "");
});

test("an untouched edit to a file named like a field of the status is not the turn's work", { skip: OLD_GIT }, async t => {
  const { side, git, turn, write, commit, stop } = await repository(t);
  await write("b", "staged", "tracked\n");
  await commit("b");
  await write("b", "staged", "the user's edit\n");
  await turn("b");
  assert.equal(await stop("b"), "");
});
