import assert from "node:assert/strict";
import test from "node:test";

import { landings, repository } from "./landing-fixture.mjs";

// Which commits a session wrote is read from HEAD's log, and Git can drop any entry of it.

test("an old log entry that Git drops during the turn hides no commit", async t => {
  const { side, git, turn, write, commit, stop, state } = await repository(t, { pushes: true });
  await git(side.a, "commit", "-q", "--allow-empty", "-m", "before");
  await turn("a");
  const entries = async () => (await git(side.a, "log", "-g", "--format=%H", "HEAD")).split("\n").length;
  const length = await entries();
  await git(side.a, "reflog", "delete", `HEAD@{${length - 1}}`);
  await write("a", "shared.txt", "ONE\n");
  const own = await commit("a");
  assert.equal(await entries(), length, "the fixture needs a log as long as before");
  assert.equal(await stop("a"), "");
  assert.deepEqual(landings(await state()).map(item => item.commits), [[own]]);
});

test("a log whose last known entry is gone gives nobody a commit", async t => {
  const { side, git, turn, write, commit, stop, state } = await repository(t, { pushes: true });
  await write("a", "shared.txt", "the user's\n");
  await commit("a");
  await git(side.a, "commit", "-q", "--allow-empty", "-m", "also the user's");
  await turn("a");
  await git(side.a, "reflog", "delete", "HEAD@{0}");
  assert.equal(await stop("a"), "");
  assert.deepEqual(landings(await state()), []);
});

test("entries of one second for one commit are not mistaken for each other", async t => {
  const { side, gitWith, turn, write, commit, stop, state } = await repository(t, { pushes: true });
  const git = gitWith({ GIT_COMMITTER_DATE: "2026-12-17T01:00:00Z" });
  const log = async format => (await git(side.a, "log", "-g", "--date=raw", `--format=${format}`, "HEAD")).split("\n");
  const start = await git(side.a, "rev-parse", "HEAD");
  const back = () => git(side.a, "reset", "-q", "--hard", start);
  await git(side.a, "commit", "-q", "--allow-empty", "-m", "dropped");
  await back();
  await write("a", "shared.txt", "the user's\n");
  await git(side.a, "commit", "-q", "-a", "-m", "the user's");
  await git(side.a, "branch", "users");
  await back();
  const [last, , same] = await log("%H %gd %gs");
  assert.equal(last, same, "the fixture needs two entries that are the same");
  await turn("a");
  await git(side.a, "reflog", "delete", "HEAD@{0}");
  await git(side.a, "checkout", "-q", "users");
  assert.equal(await stop("a"), "");
  assert.deepEqual(landings(await state()), [], "the session only moved to a branch that was there before");
  await git(side.a, "checkout", "-q", "side-a");
  await git(side.a, "checkout", "-q", "--detach");
  await git(side.a, "checkout", "-q", "side-a");
  await turn("a");
  await git(side.a, "reflog", "delete", "HEAD@{1}");
  await write("a", "shared.txt", "ONE\n");
  const own = await commit("a");
  assert.equal(await stop("a"), "");
  assert.deepEqual(landings(await state()).map(item => item.commits), [[own]], "another action at that commit is another entry");
});

test("the repository's output encoding does not change what ACC reads", async t => {
  const { repo, git, write, commit, stop, state } = await repository(t);
  await git(repo, "config", "i18n.logOutputEncoding", "UTF-16");
  await write("a", "shared.txt", "ONE\n");
  const own = await commit("a", "--all");
  assert.equal(await stop("a"), "");
  assert.deepEqual(landings(await state()).map(item => item.commits), [[own]]);
});
