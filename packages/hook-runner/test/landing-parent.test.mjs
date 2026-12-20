import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { loadSessionBinding } from "@agents-can-communicate/adapter-sdk";

import { OLD_GIT, repository } from "./landing-fixture.mjs";

// Sessions opened in a folder that holds several repositories, each working in worktrees of its own.
async function folder(t) {
  const fixture = await repository(t);
  const { base, git, hook, turn } = fixture;
  const opened = await hook("sessionStart", "x", { cwd: base });
  for (const name of ["x", "y"]) await turn(name, { cwd: base });
  const other = path.join(base, "other");
  await mkdir(other);
  await git(other, "init", "-q", "-b", "main");
  await writeFile(path.join(other, "shared.txt"), "one\n");
  await git(other, "add", "-A");
  await git(other, "commit", "-q", "-m", "base");
  const at = (repo, name) => path.join(base, `${repo}-${name}`);
  const add = (repo, name) => git(repo === "repo" ? fixture.repo : other, "worktree", "add", "-q", "-b", `${repo}-${name}`,
    at(repo, name), "main");
  const edit = async (name, worktree, text = `${name}\n`) => {
    await hook("beforeTool", name, { cwd: base, tool: "Edit", targets: [path.join(worktree, "shared.txt")] });
    await writeFile(path.join(worktree, "shared.txt"), text);
  };
  const commitIn = async (worktree, message = "work") => {
    await git(worktree, "add", "-A");
    await git(worktree, "commit", "-q", "-m", message);
    return git(worktree, "rev-parse", "HEAD");
  };
  const root = opened.service.store.root;
  const state = async () => JSON.parse(await readFile(path.join(root, "landing", "state.json"), "utf8"));
  const mine = async name => (await state()).sessions[(await loadSessionBinding({ runtimeDir: root,
    harnessSessionId: `native-${name}` })).accSessionId];
  return { ...fixture, other, at, add, edit, commitIn, state, mine, turn: name => turn(name, { cwd: base }),
    stop: name => fixture.stop(name, { cwd: base }) };
}

const commitAsked = worktree => new RegExp(`Commit your work on your current branch in the worktree ${worktree},`);

test("a turn in two repositories asks once at each end and lands in both", async t => {
  const { at, add, edit, commitIn, stop, mine } = await folder(t);
  for (const repo of ["repo", "other"]) for (const name of ["x", "y"]) await add(repo, name);
  for (const name of ["y", "x"]) for (const repo of ["repo", "other"]) await edit(name, at(repo, name));
  assert.match(await stop("x"), commitAsked(at("repo", "x")));
  const first = await commitIn(at("repo", "x"));
  assert.match(await stop("x"), commitAsked(at("other", "x")));
  const second = await commitIn(at("other", "x"));
  assert.equal(await stop("x"), "");
  assert.deepEqual((await mine("x")).landed.map(item => item.commit), [first, second]);
});

test("a turn that only commits from the shell is measured in a recent place", async t => {
  const { at, add, edit, commitIn, stop, turn, mine } = await folder(t);
  for (const name of ["x", "y"]) await add("repo", name);
  await edit("y", at("repo", "y"));
  await edit("x", at("repo", "x"));
  await commitIn(at("repo", "x"));
  assert.equal(await stop("x"), "");
  await turn("x");
  await writeFile(path.join(at("repo", "x"), "other.txt"), "from the shell\n");
  const later = await commitIn(at("repo", "x"));
  assert.equal(await stop("x"), "");
  assert.deepEqual((await mine("x")).landed.map(item => item.commit), [later]);
});

test("a worktree with a detached HEAD is no place", async t => {
  const { base, repo, git, hook, mine } = await folder(t);
  const trial = path.join(base, "trial");
  await git(repo, "worktree", "add", "-q", "--detach", trial, "main");
  await hook("beforeTool", "x", { cwd: trial, tool: "Edit", targets: [path.join(trial, "shared.txt")] });
  const entry = await mine("x");
  assert.equal(entry.whereIn, null);
  assert.deepEqual(entry.places, []);
  assert.deepEqual(entry.turn.places, []);
});

test("a guest in one place leaves the turn's other place judged", async t => {
  const { at, add, edit, hook, commitIn, stop, mine } = await folder(t);
  for (const name of ["x", "y"]) await add("repo", name);
  await add("other", "x");
  await edit("y", at("repo", "y"));
  await hook("beforeTool", "y", { cwd: at("other", "x") });
  for (const repo of ["repo", "other"]) await edit("x", at(repo, "x"));
  // The guest leaves; what it may have changed stays.
  await hook("beforeTool", "y", { cwd: at("repo", "y") });
  assert.match(await stop("x"), commitAsked(at("repo", "x")));
  const head = await commitIn(at("repo", "x"));
  await commitIn(at("other", "x"));
  assert.equal(await stop("x"), "");
  assert.deepEqual((await mine("x")).landed.map(item => item.commit), [head], "what the guest may have changed is not landed");
});

test("a peer that works only in another repository of the folder asks for no commit", async t => {
  const { at, add, edit, commitIn, stop, turn, mine } = await folder(t);
  await add("repo", "x");
  await add("other", "y");
  await edit("y", at("other", "y"));
  await edit("x", at("repo", "x"));
  assert.equal(await stop("x"), "");
  await turn("x");
  const head = await commitIn(at("repo", "x"));
  assert.equal(await stop("x"), "");
  assert.deepEqual((await mine("x")).landed.map(item => item.commit), [head]);
});

test("two sessions above the repository in one of its worktrees are not asked to commit each other's work", async t => {
  const { at, add, edit, hook, stop } = await folder(t);
  await add("repo", "x");
  await add("repo", "y");
  await edit("y", at("repo", "y"));
  await edit("x", at("repo", "x"));
  await hook("beforeTool", "y", { cwd: at("repo", "x") });
  assert.equal(await stop("x"), "");
});

test("a worktree whose path holds more than a path's characters asks nothing, and still lands", async t => {
  const { base, repo, git, add, at, edit, commitIn, stop, turn, mine } = await folder(t);
  const odd = path.join(base, "x;$(y)");
  await git(repo, "worktree", "add", "-q", "-b", "odd", odd, "main");
  await add("repo", "y");
  await edit("y", at("repo", "y"));
  await edit("x", odd);
  assert.equal(await stop("x"), "");
  await turn("x");
  const head = await commitIn(odd);
  assert.equal(await stop("x"), "");
  assert.deepEqual((await mine("x")).landed.map(item => item.commit), [head]);
});

test("a place a turn only measures asks no commit for what someone else left there", async t => {
  const { at, add, edit, git, commitIn, stop, turn } = await folder(t);
  for (const name of ["x", "y"]) await add("repo", name);
  await edit("y", at("repo", "y"));
  await edit("x", at("repo", "x"));
  await commitIn(at("repo", "x"));
  assert.equal(await stop("x"), "");
  await turn("x");
  // The person edits a file there in their editor; the turn works elsewhere.
  await writeFile(path.join(at("repo", "x"), "notes.txt"), "the person's\n");
  assert.equal(await stop("x"), "");
  await turn("x");
  // Also next to a commit made there from the shell.
  await writeFile(path.join(at("repo", "x"), "other.txt"), "from the shell\n");
  await git(at("repo", "x"), "add", "other.txt");
  await git(at("repo", "x"), "commit", "-q", "-m", "shell");
  await writeFile(path.join(at("repo", "x"), "notes.txt"), "the person's, later\n");
  assert.equal(await stop("x"), "");
});

test("the places a turn worked in are judged before those it only measures", { skip: OLD_GIT }, async t => {
  const { at, add, edit, commitIn, stop, turn } = await folder(t);
  for (const repo of ["repo", "other"]) for (const name of ["x", "y"]) await add(repo, name);
  await edit("y", at("other", "y"));
  await edit("x", at("repo", "x"));
  await commitIn(at("repo", "x"));
  assert.equal(await stop("x"), "");
  await edit("y", at("repo", "y"), "y's\n");
  const landed = await commitIn(at("repo", "y"));
  assert.ok((await stop("y")).includes("git merge "), "y finished second");
  assert.equal(await stop("y"), "", "and declined");
  await turn("x");
  await writeFile(path.join(at("repo", "x"), "shared.txt"), "x again\n");
  await commitIn(at("repo", "x"));
  await edit("x", at("other", "x"));
  assert.match(await stop("x"), commitAsked(at("other", "x")));
  assert.ok((await stop("x")).includes(`git merge ${landed} there`));
});
