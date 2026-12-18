import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { OLD_GIT, repository } from "./landing-fixture.mjs";

// What the default branch took of a peer's work, and where a session stands while Git is asked.
const lines = Array.from({ length: 20 }, (_, index) => `line ${index}`);
const text = changed => `${lines.map((value, index) => changed[index] ?? value).join("\n")}\n`;
const shareMain = async (git, repo) => {
  await git(repo, "update-ref", "refs/remotes/origin/main", "main");
  await git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
};

test("work that came by squash is not asked for again, also after the default branch moved on", { skip: OLD_GIT }, async t => {
  const { repo, side, git, turn, write, commit, stop } = await repository(t);
  await writeFile(path.join(repo, "shared.txt"), text({}));
  await git(repo, "commit", "-q", "-a", "-m", "longer");
  for (const name of ["a", "b"]) await git(side[name], "merge", "-q", "--ff-only", "main");
  await turn("a");
  await write("a", "shared.txt", text({ 2: "ONE" }));
  await commit("a");
  await stop("a");
  // Before the squash reaches this branch, the two still have to meet.
  await turn("b");
  await writeFile(path.join(repo, "shared.txt"), text({ 17: "upstream" }));
  await git(repo, "commit", "-q", "-a", "-m", "upstream");
  await git(repo, "merge", "-q", "--squash", "side-a");
  await git(repo, "commit", "-q", "-m", "squashed");
  await git(repo, "update-ref", "refs/remotes/origin/main", "main");
  await git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  await write("b", "shared.txt", text({ 2: "uno" }));
  assert.match(await stop("b"), /git merge/);
  await git(side.b, "checkout", "-q", "shared.txt");
  await git(side.b, "merge", "-q", "--ff-only", "main");
  await turn("b");
  await write("b", "shared.txt", text({ 2: "ONE and more", 17: "upstream" }));
  await commit("b");
  assert.equal(await stop("b"), "");
});

test("a squash the default branch reverted is still to be merged", { skip: OLD_GIT }, async t => {
  const { repo, side, git, turn, write, commit, stop } = await repository(t);
  await writeFile(path.join(repo, "shared.txt"), text({}));
  await git(repo, "commit", "-q", "-a", "-m", "longer");
  for (const name of ["a", "b"]) await git(side[name], "merge", "-q", "--ff-only", "main");
  await turn("a");
  await write("a", "shared.txt", text({ 2: "ONE" }));
  await commit("a");
  await stop("a");
  await git(repo, "merge", "-q", "--squash", "side-a");
  await git(repo, "commit", "-q", "-m", "squashed");
  await git(repo, "revert", "--no-edit", "HEAD");
  await shareMain(git, repo);
  await git(side.b, "merge", "-q", "--ff-only", "main");
  await turn("b");
  await write("b", "shared.txt", text({ 2: "uno" }));
  await commit("b");
  assert.match(await stop("b"), /git merge/);
});

test("a session that ends its turn in a subdirectory is asked about the files at the top", { skip: OLD_GIT }, async t => {
  const { repo, side, git, turn, write, commit, stop } = await repository(t);
  await shareMain(git, repo);
  for (const name of ["a", "b"]) await mkdir(path.join(side[name], "src"));
  // The same name one level down: a name read from the subdirectory would mean this file.
  await write("b", path.join("src", "shared.txt"), "below\n");
  await write("a", "shared.txt", "ONE\n");
  await commit("a");
  await stop("a");
  await turn("b", { cwd: path.join(side.b, "src") });
  await write("b", "shared.txt", "uno\n");
  await commit("b");
  assert.match(await stop("b", { cwd: path.join(side.b, "src") }), /git merge/);
});
