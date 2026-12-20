import assert from "node:assert/strict";
import test from "node:test";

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
  assert.equal(await stop("b"), "", "a session that ends again without doing it decided so");
  await turn("b");
  await write("b", "other.txt", "b's\n");
  await commit("b");
  assert.equal(await stop("b"), "");
  await turn("b");
  await write("b", "shared.txt", "uno\ndos\nthree\n");
  await commit("b");
  assert.ok((await stop("b")).includes(`git merge ${landed} there`), "a new change to a common file is checked again");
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
