import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { mergesCleanly } from "../src/landing-git.mjs";
import { OLD_GIT, repository } from "./landing-fixture.mjs";

// After a trial merge the branch never holds the other's commit: what was checked is remembered.

async function trial(t) {
  const fixture = await repository(t);
  const { write, commit, stop } = fixture;
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  const landed = await commit("a");
  assert.equal(await stop("a"), "");
  await write("b", "shared.txt", "uno\ntwo\nthree\n");
  await commit("b");
  assert.ok((await stop("b")).includes(`git merge ${landed} there`));
  return { ...fixture, landed };
}

test("a branch checked against a commit is not asked about it again while its new commits leave the common files alone", { skip: OLD_GIT }, async t => {
  const { write, commit, stop, turn, landed } = await trial(t);
  await write("b", "shared.txt", "one\ntwo\nthree\nuno\n");
  await commit("b", "keep apart");
  assert.equal(await stop("b"), "");
  await turn("b");
  await write("b", "other.txt", "b's\n");
  await commit("b");
  assert.equal(await stop("b"), "");
  await turn("b");
  await write("b", "shared.txt", "uno\ndos\nthree\n");
  await commit("b");
  assert.ok((await stop("b")).includes(`git merge ${landed} there`), "a new change to a common file is checked again");
});

test("a declined trial is no check: the other side is asked about it later", { skip: OLD_GIT }, async t => {
  const { write, commit, stop, turn, git, side } = await trial(t);
  assert.equal(await stop("b"), "", "a session that ends again without doing it decided so");
  const declined = (await git(side.b, "rev-parse", "HEAD")).trim();
  await turn("a");
  await write("a", "other.txt", "a's\n");
  await commit("a");
  assert.ok((await stop("a")).includes(`git merge ${declined} there`), "nobody checked the two branches");
});

test("after one side made its branch merge with the other, the other is not asked about it", { skip: OLD_GIT }, async t => {
  const { write, commit, stop, turn } = await trial(t);
  await write("b", "shared.txt", "one\ntwo\nthree\nuno\n");
  const kept = await commit("b", "keep apart");
  assert.equal(await stop("b"), "");
  await turn("a");
  await write("a", "other.txt", "a's\n");
  await commit("a");
  assert.equal(await stop("a"), "", "b checked a's branch, and a changed no common file since");
  await turn("a");
  await write("a", "shared.txt", "ONE\nTWO\nthree\n");
  await commit("a");
  assert.ok((await stop("a")).includes(`git merge ${kept} there`), "a new change to a common file is checked again");
});

test("after a check, the other side's later commits on other files ask nothing again", { skip: OLD_GIT }, async t => {
  const { write, commit, stop, turn } = await trial(t);
  await write("b", "shared.txt", "one\ntwo\nthree\nuno\n");
  await commit("b", "keep apart");
  assert.equal(await stop("b"), "");
  await turn("a");
  await write("a", "other.txt", "a's\n");
  await commit("a");
  assert.equal(await stop("a"), "");
  await turn("b");
  await write("b", "b.txt", "b's\n");
  await commit("b");
  assert.equal(await stop("b"), "", "a's new commit changed none of b's files");
});

// The loose objects of a repository: what a command that writes objects adds.
const objectsOf = async repo => (await readdir(path.join(repo, ".git", "objects"), { recursive: true }))
  .filter(name => /^[0-9a-f]{2}[\\/][0-9a-f]+$/.test(name)).sort();

test("checking a pair writes no object to the repository", { skip: OLD_GIT }, async t => {
  const { repo, write, commit, stop, state } = await trial(t);
  await write("b", "shared.txt", "one\ntwo\nthree\nuno\n");
  const kept = await commit("b", "keep apart");
  const before = await objectsOf(repo);
  assert.equal(await stop("b"), "");
  assert.deepEqual(await objectsOf(repo), before);
  assert.ok(Object.values((await state()).sessions).some(item => item.checked.some(pair => pair.head === kept)));
});

test("the check of a merge runs no program the repository configures", { skip: OLD_GIT }, async t => {
  const { repo, base, git, write, commit, stop, state } = await trial(t);
  const marker = path.join(base, "driver-ran");
  await git(repo, "config", "merge.mark.driver", `touch '${marker}'; false`);
  await writeFile(path.join(repo, ".git", "info", "attributes"), "* merge=mark\n");
  await write("b", "shared.txt", "one\ntwo\nthree\nuno\n");
  await commit("b", "keep apart");
  assert.equal(await stop("b"), "");
  assert.equal(existsSync(marker), false, "Git reads none of the repository's configuration for it");
  assert.ok(Object.values((await state()).sessions).some(item => item.checked.length === 1),
    "a driver Git does not know merges as text");
});

test("a repository whose path holds a list separator or a line end is checked too", { skip: OLD_GIT || process.platform === "win32" }, async t => {
  const { base, gitWith } = await repository(t);
  const git = gitWith({});
  const repo = path.join(base, "pro:ject\nnext");
  await git(base, "init", "-q", "-b", "main", repo);
  await writeFile(path.join(repo, "f.txt"), "1\n2\n3\n4\n5\n");
  await git(repo, "add", "-A");
  await git(repo, "commit", "-q", "-m", "base");
  await git(repo, "checkout", "-q", "-b", "x");
  await writeFile(path.join(repo, "f.txt"), "1\nX\n3\n4\n5\n");
  const x = (await git(repo, "commit", "-q", "-am", "x"), await git(repo, "rev-parse", "HEAD"));
  await git(repo, "checkout", "-q", "main");
  await writeFile(path.join(repo, "f.txt"), "1\n2\n3\n4\nM\n");
  const main = (await git(repo, "commit", "-q", "-am", "m"), await git(repo, "rev-parse", "HEAD"));
  const here = { worktree: repo, commonDir: path.join(repo, ".git"), deadlineAt: Date.now() + 60_000 };
  assert.equal(await mergesCleanly(here, main, x), true);
});

test("a merge that needs a merge base of its own writes its objects outside the repository", { skip: OLD_GIT }, async t => {
  const { repo, side, git, write, commit } = await repository(t);
  // Criss-cross: each side merged the other's first commit, so the two have two merge bases.
  await write("a", "shared.txt", "one\ntwo\nthree\nA\n");
  const a1 = await commit("a");
  await write("b", "shared.txt", "B\none\ntwo\nthree\n");
  const b1 = await commit("b");
  await git(side.a, "merge", "-q", "--no-edit", b1);
  await git(side.b, "merge", "-q", "--no-edit", a1);
  await write("a", "other.txt", "a's\n");
  const a3 = await commit("a");
  await write("b", "b.txt", "b's\n");
  const b3 = await commit("b");
  assert.equal((await git(repo, "merge-base", "--all", a3, b3)).split("\n").length, 2);
  const before = await objectsOf(repo);
  const commonDir = path.join(repo, ".git");
  assert.equal(await mergesCleanly({ worktree: side.b, commonDir, deadlineAt: Date.now() + 60_000 }, b3, a3), true);
  assert.deepEqual(await objectsOf(repo), before);
});
