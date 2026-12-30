import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { landings, OLD_GIT, repository } from "./landing-fixture.mjs";

// A branch is finished when it is pushed, without a word of its session: before that nobody is asked about
// it (docs/design/2026-12-29-landing-when-ready.md). What a session says itself is in landing-ready.test.mjs.

async function withRemote(t, { late = false } = {}) {
  const fixture = await repository(t);
  const { base, repo, side, git, write, commit } = fixture;
  const remote = path.join(base, "remote.git");
  const connect = async () => {
    await git(base, "init", "-q", "--bare", "-b", "main", remote);
    await git(repo, "remote", "add", "origin", remote);
    await git(repo, "push", "-q", "origin", "main");
  };
  if (!late) await connect();
  const push = name => git(side[name], "push", "-q", "origin", `side-${name}`);
  const change = async (name, text, file = "shared.txt") => { await write(name, file, text); return commit(name); };
  // Nobody says here that a branch is ready.
  const stop = (name, extra) => fixture.stop(name, { ...extra, finished: false });
  return { ...fixture, connect, push, change, stop };
}

const asksAbout = (text, commit) => assert.ok(text.includes(`git merge ${commit} there`), text || "nothing was asked");

test("work that is not pushed is neither asked about nor offered", { skip: OLD_GIT }, async t => {
  const { change, write, stop, turn, push, state } = await withRemote(t);
  await change("a", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "");
  assert.deepEqual(landings(await state()), [], "a commit nobody pushed is not finished work");
  await change("b", "uno\ntwo\nthree\n");
  await write("b", "other.txt", "not committed\n");
  assert.equal(await stop("b"), "", "no commit is asked for and no merge");
  await turn("a");
  await push("a");
  assert.equal(await stop("a"), "", "b is not finished");
  assert.equal(landings(await state()).length, 1);
  await turn("b");
  await change("b", "uno\ndos\nthree\n");
  assert.equal(await stop("b"), "", "a peer that finished says nothing to a session that did not");
});

test("the second session to push is asked at the end of the turn that pushed, once", { skip: OLD_GIT }, async t => {
  const { change, write, stop, turn, push } = await withRemote(t);
  const first = await change("a", "ONE\ntwo\nthree\n");
  await push("a");
  assert.equal(await stop("a"), "");
  await change("b", "uno\ntwo\nthree\n");
  assert.equal(await stop("b"), "");
  // The person approves the work, and this turn only pushes it.
  await turn("b");
  await push("b");
  await write("b", "other.txt", "the next work\n");
  const text = await stop("b");
  asksAbout(text, first);
  assert.match(text, /Your branch is pushed already: if this gave it a commit, push that same branch again/);
  assert.doesNotMatch(text, /commit your work on your branch in that worktree/, "the next work is no part of the pushed one");
  assert.equal(await stop("b"), "", "it decided so");
  await turn("b");
  await write("b", "other.txt", "more of it\n");
  assert.equal(await stop("b"), "", "nothing was pushed since");
});

test("a branch the person pushed between two turns is asked about at the next end", { skip: OLD_GIT }, async t => {
  const { change, stop, turn, push } = await withRemote(t);
  const first = await change("a", "ONE\ntwo\nthree\n");
  await push("a");
  assert.equal(await stop("a"), "");
  await change("b", "uno\ntwo\nthree\n");
  assert.equal(await stop("b"), "");
  await push("b");
  await turn("b");
  asksAbout(await stop("b"), first);
});

test("a session opened elsewhere is asked when a turn only pushes from the shell", { skip: OLD_GIT }, async t => {
  const { repo, side, change, hook, stop, turn, push } = await withRemote(t);
  const first = await change("a", "ONE\ntwo\nthree\n");
  await push("a");
  assert.equal(await stop("a"), "");
  await hook("turnEnd", "b");
  await hook("sessionEnd", "b");
  const at = { cwd: repo };
  await hook("sessionStart", "c", at);
  await turn("c", at);
  await hook("beforeTool", "c", { ...at, tool: "Edit", targets: [path.join(side.b, "shared.txt")] });
  await change("b", "uno\ntwo\nthree\n");
  assert.equal(await stop("c", at), "");
  await turn("c", at);
  await push("b");
  asksAbout(await stop("c", at), first);
});

test("a review fix pushed later is asked about again only where it changed a common file", { skip: OLD_GIT }, async t => {
  const { change, stop, turn, push } = await withRemote(t);
  const first = await change("a", "ONE\ntwo\nthree\n");
  await push("a");
  assert.equal(await stop("a"), "");
  await change("b", "uno\ntwo\nthree\n");
  await push("b");
  asksAbout(await stop("b"), first);
  await change("b", "one\ntwo\nthree\nuno\n");
  await push("b");
  assert.equal(await stop("b"), "");
  await turn("b");
  await change("b", "a fix\n", "other.txt");
  await push("b");
  assert.equal(await stop("b"), "", "the checked files are as they were");
  await turn("b");
  await change("b", "one\ntwo\nthree\nuno\ndos\n");
  await push("b");
  asksAbout(await stop("b"), first);
});

test("a commit an earlier version landed counts once it is pushed", { skip: OLD_GIT }, async t => {
  const { root, side, repo, state, change, stop, turn, connect, push } = await withRemote(t, { late: true });
  const landUnfinished = async commit => {
    const now = await state();
    const [id, entry] = Object.entries(now.sessions).find(([, item]) => item.wrote.includes(commit));
    entry.landed = [{ commit, at: new Date().toISOString(), commits: [commit], files: ["shared.txt"], worktree: side.a,
      branch: "refs/heads/side-a", commonDir: path.join(repo, ".git") }];
    await writeFile(path.join(root, "landing", "state.json"), JSON.stringify({ ...now, sessions: { ...now.sessions, [id]: entry } }));
  };
  const first = await change("a", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "");
  // Version 0.19.0 landed it at the end of that turn, pushed or not.
  await landUnfinished(first);
  await connect();
  await change("b", "uno\ntwo\nthree\n");
  await push("b");
  assert.equal(await stop("b"), "", "a's commit is not pushed");
  await push("a");
  await turn("b");
  await change("b", "uno\ndos\nthree\n");
  await push("b");
  asksAbout(await stop("b"), first);
});

test("a commit made while another session is in the worktree is not taken for this session's once pushed", { skip: OLD_GIT }, async t => {
  const { side, change, hook, stop, turn, push, state } = await withRemote(t);
  await change("a", "ONE\ntwo\nthree\n");
  await push("a");
  assert.equal(await stop("a"), "");
  // Opened in b's worktree after b's turn began, with no turn of its own yet.
  await hook("sessionStart", "c", { cwd: side.b });
  await change("b", "uno\ntwo\nthree\n");
  assert.equal(await stop("b"), "");
  await hook("sessionEnd", "c", { cwd: side.b });
  await turn("b");
  await push("b");
  assert.equal(await stop("b"), "");
  assert.equal(landings(await state()).length, 1);
});

test("a peer's push between its turns counts without another turn of the peer", { skip: OLD_GIT }, async t => {
  const { change, push, stop } = await withRemote(t);
  const first = await change("a", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "");
  // The user pushes it, and its session takes no further turn.
  await push("a");
  await change("b", "uno\ntwo\nthree\n");
  await push("b");
  asksAbout(await stop("b"), first);
});

test("a commit that somebody pushed as another branch is not this branch's push", { skip: OLD_GIT }, async t => {
  const { git, side, change, push, stop, turn } = await withRemote(t);
  const first = await change("a", "ONE\ntwo\nthree\n");
  await git(side.a, "push", "-q", "origin", "HEAD:refs/heads/theirs");
  assert.equal(await stop("a"), "");
  await change("b", "uno\ntwo\nthree\n");
  await push("b");
  assert.equal(await stop("b"), "", "a's own branch is not pushed");
  // The name its own upstream has is its push.
  await git(side.a, "branch", "-q", "--set-upstream-to=origin/theirs");
  await turn("b");
  await change("b", "uno\ndos\nthree\n");
  await push("b");
  asksAbout(await stop("b"), first);
});

test("a peer's newer draft does not hide what it pushed before", { skip: OLD_GIT }, async t => {
  const { change, push, stop, turn } = await withRemote(t);
  const first = await change("a", "ONE\ntwo\nthree\n");
  assert.equal(await stop("a"), "");
  await push("a");
  await turn("a");
  await change("a", "ONE\nTWO\nthree\n");
  assert.equal(await stop("a"), "");
  await change("b", "uno\ntwo\nthree\n");
  await push("b");
  asksAbout(await stop("b"), first);
});

test("a commit pushed in the middle of a turn counts, and the one after it does not", { skip: OLD_GIT }, async t => {
  const { change, push, stop } = await withRemote(t);
  const first = await change("a", "ONE\ntwo\nthree\n");
  await push("a");
  await change("a", "ONE\nTWO\nthree\n");
  assert.equal(await stop("a"), "");
  await change("b", "uno\ntwo\nthree\n");
  await push("b");
  asksAbout(await stop("b"), first);
});

test("the newer of what a peer pushed and what it said is ready is offered", { skip: OLD_GIT }, async t => {
  for (const order of ["ready last", "pushed last"]) {
    await t.test(order, async t => {
      const { side, change, push, ready, stop, turn } = await withRemote(t);
      const first = await change("a", "a\n", "a.txt");
      if (order === "ready last") await push("a"); else await ready("a", side.a);
      assert.equal(await stop("a"), "");
      await turn("a");
      const next = await change("a", "ONE\ntwo\nthree\n");
      if (order === "ready last") await ready("a", side.a); else await push("a");
      assert.equal(await stop("a"), "");
      await turn("a");
      await change("a", "ONE\nTWO\nthree\n");
      assert.equal(await stop("a"), "", "a draft");
      await change("b", "uno\ntwo\nthree\n");
      await push("b");
      asksAbout(await stop("b"), next);
      assert.notEqual(first, next);
    });
  }
});

test("a push to another remote, or of a branch under this one's name, is not this branch's push", { skip: OLD_GIT }, async t => {
  const { base, repo, git, side, change, push, stop, turn } = await withRemote(t);
  await git(base, "init", "-q", "--bare", "-b", "main", path.join(base, "fork.git"));
  await git(repo, "remote", "add", "fork", path.join(base, "fork.git"));
  const first = await change("a", "ONE\ntwo\nthree\n");
  await git(side.a, "push", "-q", "fork", "side-a");
  await git(side.a, "push", "-q", "origin", "HEAD:refs/heads/side-a/review");
  assert.equal(await stop("a"), "");
  await change("b", "uno\ntwo\nthree\n");
  await push("b");
  assert.equal(await stop("b"), "");
  // Where this branch is told to push to that remote, it is.
  await git(repo, "config", "branch.side-a.pushRemote", "fork");
  await turn("b");
  await change("b", "uno\ndos\nthree\n");
  await push("b");
  asksAbout(await stop("b"), first);
});

test("the remote's own fetch and push settings say where a push shows", { skip: OLD_GIT }, async t => {
  const { repo, git, side, change, push, stop, turn, state } = await withRemote(t);
  // The first of them only fetches: it says nothing about where a push shows.
  await git(repo, "config", "remote.origin.fetch", "refs/heads/side-a");
  await git(repo, "config", "--add", "remote.origin.fetch", "+refs/heads/*:refs/remotes/cache/*");
  const first = await change("a", "ONE\ntwo\nthree\n");
  await push("a");
  assert.equal(await stop("a"), "");
  await change("b", "uno\ntwo\nthree\n");
  await push("b");
  asksAbout(await stop("b"), first);
  // A branch that Git pushes to another name is not pushed by the branch that has its own.
  await git(repo, "config", "remote.origin.push", "refs/heads/*:refs/review/*");
  await turn("a");
  const next = await change("a", "ONE\nTWO\nthree\n");
  await git(side.a, "push", "-q", "origin", "HEAD:refs/heads/side-a");
  await stop("a");
  assert.equal(landings(await state()).some(item => item.commit === next), false, "nothing shows that push");
  // Nor does what the settings leave out, whatever else comes to be under that name.
  await git(repo, "config", "--unset", "remote.origin.push");
  await git(repo, "config", "--add", "remote.origin.fetch", "^refs/heads/side-a");
  await git(repo, "update-ref", "refs/remotes/cache/side-a", next);
  await turn("a");
  await stop("a");
  assert.equal(landings(await state()).some(item => item.commit === next), false, "side-a is not tracked");
});
