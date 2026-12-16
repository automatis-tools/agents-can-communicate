import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { writeLandingEnabled } from "../../cli/src/landing-settings.mjs";
import { landings, repository } from "./landing-fixture.mjs";

// Landing acts only on a session's own work: what it found, checked out, pulled or shares is not its own.
test("nobody is asked to commit or merge on the shared branch", async t => {
  const { repo, git, hook, turn, write, commit, stop } = await repository(t);
  await turn("main");
  await writeFile(path.join(repo, "shared.txt"), "main\n");
  assert.equal(await stop("main"), "");
  await write("a", "shared.txt", "ONE\n");
  await commit("a");
  await stop("a");
  assert.equal(await stop("main"), "");
  // Its name comes from the remote when the clone knows it.
  await git(repo, "switch", "-q", "-c", "develop");
  await git(repo, "update-ref", "refs/remotes/origin/develop", "main");
  await git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/develop");
  assert.equal(await stop("main"), "");
  await hook("sessionEnd", "main");
});

test("files that were uncommitted before the turn are not the session's work", async t => {
  const { turn, write, commit, stop } = await repository(t);
  await write("a", "shared.txt", "the user's unfinished edit\n");
  await turn("a");
  assert.equal(await stop("a"), "", "a question that changed nothing ends as usual");
  await write("b", "shared.txt", "uno\n");
  await commit("b");
  await stop("b");
  assert.equal(await stop("a"), "");
  await write("a", "shared.txt", "now the session changed it too\n");
  assert.match(await stop("a"), /git merge/);
});

test("two sessions in one worktree are not asked to commit each other's work", async t => {
  const { side, turn, write, stop } = await repository(t);
  await turn("c", { cwd: side.a });
  await write("a", "shared.txt", "half done by the other one\n");
  assert.equal(await stop("a"), "");
});

test("a tracked file left out of the commit does not hold the turn again", async t => {
  const { side, git, write, stop } = await repository(t);
  await write("a", "shared.txt", "ONE\n");
  await write("a", "other.txt", "local setting\n");
  assert.match(await stop("a"), /Commit your work/);
  for (const text of ["ONE\n", "ONE!\n"]) {
    await write("a", "shared.txt", `${text}more\n`);
    await git(side.a, "commit", "-q", "-m", "work", "shared.txt");
    assert.equal(await stop("a"), "");
  }
});

test("all requests of one turn together are limited, and the next turn starts anew", async t => {
  const { side, git, turn, write, commit, stop } = await repository(t);
  let held = 0;
  await write("b", "shared.txt", "uno\n");
  await commit("b");
  for (let round = 0; round < 8; round += 1) {
    await write("a", "shared.txt", `ONE ${round}\n`);
    await commit("a");
    await stop("a");
    if (await stop("b") !== "") held += 1;
  }
  assert.equal(held, 4);
  await turn("b");
  await write("b", "shared.txt", "due\n");
  assert.match(await stop("b"), /git merge/);
  assert.notEqual(await git(side.a, "rev-parse", "HEAD"), "");
});

test("a branch that was only checked out is nobody's work here", async t => {
  const { repo, side, git, turn, write, commit, stop, state } = await repository(t);
  await git(repo, "switch", "-q", "-c", "review");
  await writeFile(path.join(repo, "shared.txt"), "somebody's pull request\n");
  await git(repo, "commit", "-q", "-a", "-m", "review me");
  await git(repo, "switch", "-q", "main");
  await turn("a");
  await git(side.a, "switch", "-q", "review");
  assert.equal(await stop("a"), "");
  assert.deepEqual(landings(await state()), []);
  // And a session that only answers on a branch with older work is not held.
  await write("b", "shared.txt", "uno\n");
  await commit("b");
  await stop("b");
  assert.equal(await stop("a"), "");
});

test("a file that came from the default branch is not a common change", async t => {
  const { repo, side, git, write, commit, stop } = await repository(t);
  await writeFile(path.join(repo, "shared.txt"), "upstream\n");
  await git(repo, "commit", "-q", "-a", "-m", "upstream");
  await write("a", "other.txt", "changed\n");
  await commit("a");
  await git(side.a, "merge", "-q", "--no-edit", "main");
  await stop("a");
  await write("b", "shared.txt", "uno\n");
  await commit("b");
  assert.equal(await stop("b"), "");
});

test("work the default branch already took by squash is not asked for again", async t => {
  const { repo, side, git, turn, write, commit, stop } = await repository(t);
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  await commit("a");
  await stop("a");
  await git(repo, "merge", "-q", "--squash", "side-a");
  await git(repo, "commit", "-q", "-m", "squashed");
  await git(repo, "update-ref", "refs/remotes/origin/main", "main");
  await git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  await git(side.b, "merge", "-q", "--ff-only", "main");
  await turn("b");
  await write("b", "shared.txt", "ONE\ntwo\nTHREE\n");
  await commit("b");
  assert.equal(await stop("b"), "");
});

test("a second branch in one session does not hide the first", async t => {
  const { side, git, turn, write, commit, stop } = await repository(t);
  await write("a", "shared.txt", "ONE\n");
  await commit("a");
  await stop("a");
  await turn("a");
  await git(side.a, "switch", "-q", "-c", "side-a2", "main");
  await write("a", "other.txt", "changed\n");
  await commit("a");
  await stop("a");
  await write("b", "shared.txt", "uno\n");
  assert.match(await stop("b"), /"shared\.txt"/);
});

test("a session that added its own worktree during the turn lands and merges from there", async t => {
  const { base, repo, git, turn, write, commit, stop } = await repository(t);
  await write("a", "shared.txt", "ONE\n");
  await commit("a");
  await stop("a");
  await turn("inside", { cwd: repo });
  const added = path.join(base, "added");
  await git(repo, "worktree", "add", "-q", "-b", "added", added, "main");
  await writeFile(path.join(added, "shared.txt"), "uno\n");
  assert.match(await stop("inside", { cwd: added }), /git merge/);
});

test("sessions opened above the repository land and merge in worktrees they added", async t => {
  const { base, repo, git, hook, turn, stop } = await repository(t);
  const room = await hook("sessionStart", "x", { cwd: base });
  await writeLandingEnabled(room.service.store.root, true);
  const added = name => path.join(base, `added-${name}`);
  for (const name of ["x", "y"]) {
    await turn(name, { cwd: base });
    await git(repo, "worktree", "add", "-q", "-b", `added-${name}`, added(name), "main");
    await writeFile(path.join(added(name), "shared.txt"), `${name}\n`);
  }
  await git(added("x"), "commit", "-q", "-a", "-m", "x");
  assert.equal(await stop("x", { cwd: added("x") }), "");
  assert.match(await stop("y", { cwd: added("y") }), /git merge/);
});

test("what one side already merged is not between them any more", async t => {
  const { side, git, turn, write, commit, stop } = await repository(t);
  await write("a", "shared.txt", "ONE\n");
  await commit("a");
  await stop("a");
  await write("b", "shared.txt", "ONE uno\n");
  await commit("b");
  await git(side.b, "merge", "-q", "-s", "ours", "--no-edit", "side-a");
  await stop("b");
  // Each side goes on, in files the other never touched.
  await turn("a");
  await write("a", "other.txt", "a\n");
  await commit("a");
  assert.equal(await stop("a"), "");
  await turn("b");
  await write("b", "third.txt", "b\n");
  await commit("b");
  assert.equal(await stop("b"), "");
});

test("a session that moved to an older worktree is not given what it found there", async t => {
  const { side, repo, turn, write, stop, hook } = await repository(t);
  await write("b", "shared.txt", "left by somebody\n");
  await hook("sessionEnd", "b");
  await new Promise(resolve => setTimeout(resolve, 1_100));
  await turn("mover", { cwd: repo });
  assert.equal(await stop("mover", { cwd: side.b }), "");
});
