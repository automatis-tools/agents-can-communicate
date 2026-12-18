import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { writeLandingEnabled } from "../../cli/src/landing-settings.mjs";
import { OLD_GIT, landings, repository } from "./landing-fixture.mjs";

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

test("a repository that does not say which branch is shared holds nobody", { skip: OLD_GIT }, async t => {
  const { repo, git, write, commit, stop } = await repository(t);
  await git(repo, "branch", "-m", "main", "develop");
  // Its name starts and ends as a usual one, and it is none.
  await git(repo, "branch", "main/topic/main");
  await write("a", "shared.txt", "ONE\n");
  assert.equal(await stop("a"), "");
  await commit("a");
  await stop("a");
  await write("b", "shared.txt", "uno\n");
  assert.equal(await stop("b"), "");
  // A remote's default branch that is gone says nothing either, whatever else is here.
  await git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/gone");
  await git(repo, "branch", "-m", "main/topic/main", "main");
  assert.equal(await stop("b"), "");
  await git(repo, "update-ref", "refs/remotes/origin/develop", "develop");
  await git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/develop");
  assert.match(await stop("b"), /git merge/);
});

test("a file left uncommitted in an earlier turn is not this turn's work", async t => {
  const { side, git, turn, write, commit, stop } = await repository(t);
  await write("b", "shared.txt", "a local setting\n");
  await stop("b");
  await write("a", "shared.txt", "ONE\n");
  await commit("a");
  await stop("a");
  await turn("b");
  await write("b", "other.txt", "changed\n");
  await git(side.b, "commit", "-q", "-m", "other", "other.txt");
  assert.equal(await stop("b"), "");
});

test("files that were uncommitted before the turn are not the session's work", { skip: OLD_GIT }, async t => {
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

test("a commit the user made between two turns is not the session's work", { skip: OLD_GIT }, async t => {
  const { side, git, turn, write, commit, stop, state } = await repository(t);
  await write("a", "other.txt", "changed\n");
  const first = await commit("a");
  await stop("a");
  await write("a", "shared.txt", "the user's\n");
  await commit("a");
  await write("b", "shared.txt", "uno\n");
  await commit("b");
  assert.equal(await stop("b"), "");
  await turn("a");
  await write("a", "third.txt", "new\n");
  const last = await commit("a");
  assert.equal(await stop("a"), "");
  const [own] = landings(await state()).filter(item => item.branch.endsWith("side-a"));
  assert.deepEqual(own.commits, [last, first]);
  // Its own first commit still counts in a later turn.
  await write("b", "other.txt", "also\n");
  await commit("b");
  assert.match(await stop("b"), /git merge/);
  assert.equal(await git(side.a, "status", "--porcelain"), "");
});

test("commits of a turn the user interrupted are not known to be the session's", async t => {
  const { side, hook, turn, write, commit, stop, state } = await repository(t);
  await write("a", "other.txt", "changed\n");
  await commit("a");
  await hook("beforeTool", "a", { cwd: side.a });
  // The user interrupts here: no hook runs at the end of this turn, and the user can commit next.
  await write("a", "shared.txt", "the user's\n");
  await commit("a");
  await turn("a");
  assert.equal(await stop("a"), "");
  assert.deepEqual(landings(await state()), []);
});

test("commits of a held turn are still the session's when the user interrupts it", { skip: OLD_GIT }, async t => {
  const { turn, write, commit, stop, state } = await repository(t);
  await write("b", "shared.txt", "uno\n");
  await commit("b");
  await stop("b");
  await write("a", "shared.txt", "ONE\n");
  const own = await commit("a");
  assert.match(await stop("a"), /git merge/);
  await turn("a");
  assert.equal(await stop("a"), "");
  assert.deepEqual(landings(await state()).find(item => item.branch.endsWith("side-a")).commits, [own]);
});

test("a commit made here just before the turn is not the session's when it switches to it", async t => {
  const { side, git, turn, write, commit, stop, state } = await repository(t);
  await git(side.a, "switch", "-q", "-c", "draft");
  await write("a", "shared.txt", "the user's\n");
  await commit("a");
  await git(side.a, "switch", "-q", "side-a");
  await turn("a");
  await git(side.a, "switch", "-q", "draft");
  assert.equal(await stop("a"), "");
  assert.deepEqual(landings(await state()), []);
});

test("a branch that went back for a while keeps the session's commits", { skip: OLD_GIT }, async t => {
  const { side, git, hook, turn, write, commit, stop } = await repository(t);
  await write("a", "shared.txt", "ONE\n");
  const own = await commit("a");
  await stop("a");
  await write("b", "shared.txt", "uno\n");
  await commit("b");
  // A client that cannot be held lands without a merge.
  await stop("b", { holds: false });
  await turn("a");
  for (const at of ["HEAD~1", own]) {
    await git(side.a, "reset", "-q", "--hard", at);
    await hook("beforeTool", "a", { cwd: side.a });
  }
  await write("a", "other.txt", "changed\n");
  await commit("a");
  assert.match(await stop("a"), /git merge/, "both changed the file of the earlier commit");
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

test("all requests of one turn together are limited, and the next turn starts anew", { skip: OLD_GIT }, async t => {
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

test("work that came by squash is not asked for again, also after the default branch moved on", { skip: OLD_GIT }, async t => {
  const { repo, side, git, turn, write, commit, stop } = await repository(t);
  const lines = Array.from({ length: 20 }, (_, index) => `line ${index}`);
  const text = changed => `${lines.map((value, index) => changed[index] ?? value).join("\n")}\n`;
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

test("a cherry-pick of the peer's work does not end the need to merge", { skip: OLD_GIT }, async t => {
  const { repo, side, git, turn, write, commit, stop } = await repository(t);
  await git(repo, "update-ref", "refs/remotes/origin/main", "main");
  await git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  const landed = await commit("a");
  await stop("a");
  await turn("b");
  // With -x it is another commit, also when both are made within one second.
  await git(side.b, "cherry-pick", "-x", landed);
  await git(side.b, "revert", "--no-edit", "HEAD");
  await write("b", "shared.txt", "uno\ntwo\nthree\n");
  await commit("b");
  assert.match(await stop("b"), /git merge/);
});

test("a second branch in one session does not hide the first", { skip: OLD_GIT }, async t => {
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
  assert.match(await stop("b"), /git merge/);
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
