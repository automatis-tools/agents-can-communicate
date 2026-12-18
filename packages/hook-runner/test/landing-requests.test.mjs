import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { OLD_GIT, landings, repository } from "./landing-fixture.mjs";

// What a held turn is asked for: each request once a turn, and a turn held at most four times.

/** Sessions beside a and b, each in a worktree of its own, which landed a file of its own. */
async function peersThatLanded({ base, repo, side, git, turn, write, commit, stop }, names) {
  const commits = [];
  for (const name of names) {
    side[name] = path.join(base, name);
    await git(repo, "worktree", "add", "-q", "-b", `side-${name}`, side[name]);
    await turn(name);
    await write(name, `${name}.txt`, `${name}'s\n`);
    commits.push(await commit(name));
    await stop(name);
  }
  return commits;
}

test("a turn is held at most four times, and the next turn starts anew", { skip: OLD_GIT }, async t => {
  const fixture = await repository(t);
  const { turn, write, commit, stop } = fixture;
  const names = ["c", "d", "e", "f", "g"];
  const landed = await peersThatLanded(fixture, names);
  for (const name of names) await write("b", `${name}.txt`, "b's\n");
  await commit("b");
  for (const each of landed.slice(0, 4)) assert.match(await stop("b"), new RegExp(`git merge ${each}`));
  assert.equal(await stop("b"), "");
  await turn("b");
  await write("b", "g.txt", "b's again\n");
  assert.match(await stop("b"), /git merge/);
});

test("a declined merge leaves the next one to offer", { skip: OLD_GIT }, async t => {
  const { base, repo, side, git, turn, write, commit, stop } = await repository(t);
  side.c = path.join(base, "c");
  await git(repo, "worktree", "add", "-q", "-b", "side-c", side.c);
  await turn("c");
  await write("a", "shared.txt", "ONE\n");
  const first = await commit("a");
  await stop("a");
  await write("c", "other.txt", "c's\n");
  const second = await commit("c");
  await stop("c");
  await write("b", "shared.txt", "uno\n");
  await write("b", "other.txt", "b's\n");
  await commit("b");
  assert.match(await stop("b"), new RegExp(`git merge ${first}`));
  assert.match(await stop("b"), new RegExp(`git merge ${second}`));
  assert.equal(await stop("b"), "");
});

test("a declined merge is not offered again under another id, nor its commit request", { skip: OLD_GIT }, async t => {
  const { side, git, turn, write, commit, stop, state } = await repository(t);
  await write("a", "shared.txt", "ONE\n");
  const first = await commit("a");
  await stop("a");
  // b leaves its work uncommitted: the merge request asks for the commit as well.
  await write("b", "shared.txt", "uno\n");
  assert.match(await stop("b"), new RegExp(`commit your work.*git merge ${first}`, "s"));
  await turn("a");
  await git(side.a, "commit", "-q", "--allow-empty", "-m", "the same again");
  await stop("a");
  assert.equal(landings(await state()).at(-1)?.commit, await git(side.a, "rev-parse", "HEAD"), "a landed the new id");
  assert.equal(await stop("b"), "");
});

test("after a declined commit, no merge is offered for the work left uncommitted", { skip: OLD_GIT }, async t => {
  const fixture = await repository(t);
  const { write, stop } = fixture;
  const [first] = await peersThatLanded(fixture, ["c", "d"]);
  for (const name of ["c", "d"]) await write("b", `${name}.txt`, "b's\n");
  assert.match(await stop("b"), new RegExp(`commit your work.*git merge ${first}`, "s"));
  // Git would refuse d's merge over b's uncommitted d.txt.
  assert.equal(await stop("b"), "");
});

test("no merge is asked for that Git would refuse over a file left from before the turn", { skip: OLD_GIT }, async t => {
  const { side, git, turn, write, commit, stop } = await repository(t);
  await write("a", "shared.txt", "ONE\n");
  await write("a", "local.txt", "a's\n");
  await commit("a");
  await stop("a");
  // The user's own file, there before b's turn began; b commits only its task.
  await write("b", "local.txt", "the user's\n");
  await turn("b");
  await write("b", "shared.txt", "uno\n");
  await git(side.b, "commit", "-q", "-m", "work", "--", "shared.txt");
  assert.equal(await stop("b"), "");
});
