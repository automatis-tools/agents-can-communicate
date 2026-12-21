import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

import { loadSessionBinding } from "@agents-can-communicate/adapter-sdk";

import { noteToolCall, noteTurnStart } from "../src/landing.mjs";

import { whereText } from "../src/landing-text.mjs";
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
  const idOf = async name => (await loadSessionBinding({ runtimeDir: root, harnessSessionId: `native-${name}` })).accSessionId;
  // The folder's sessions are in the folder's own workspace.
  return { ...fixture, root, other, at, add, edit, commitIn, state, mine, idOf, turn: name => turn(name, { cwd: base }),
    stop: name => fixture.stop(name, { cwd: base }) };
}

// A literal match: a Windows path is no pattern.
const commitAsked = worktree => text => text.includes(`Commit your work on your current branch ${whereText(worktree)},`);
const asksCommit = (text, worktree) => assert.ok(commitAsked(worktree)(text), text);

test("a turn in two repositories asks once at each end and lands in both", async t => {
  const { at, add, edit, commitIn, stop, mine } = await folder(t);
  for (const repo of ["repo", "other"]) for (const name of ["x", "y"]) await add(repo, name);
  for (const name of ["y", "x"]) for (const repo of ["repo", "other"]) await edit(name, at(repo, name));
  asksCommit(await stop("x"), at("repo", "x"));
  const first = await commitIn(at("repo", "x"));
  asksCommit(await stop("x"), at("other", "x"));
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
  asksCommit(await stop("x"), at("repo", "x"));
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
  asksCommit(await stop("x"), at("other", "x"));
  assert.ok((await stop("x")).includes(`git merge ${landed} there`));
});

test("a place the turn only measured is judged from its first tool call on", async t => {
  const { at, add, edit, commitIn, stop, turn, hook, base } = await folder(t);
  for (const name of ["x", "y"]) await add("repo", name);
  await edit("y", at("repo", "y"));
  await edit("x", at("repo", "x"));
  await commitIn(at("repo", "x"));
  assert.equal(await stop("x"), "");
  await turn("x");
  // The person edits a file there after the turn began; the turn then only reads there.
  await writeFile(path.join(at("repo", "x"), "notes.txt"), "the person's\n");
  await hook("beforeTool", "x", { cwd: at("repo", "x"), tool: "Read" });
  assert.equal(await stop("x"), "", "the edit came before the turn came there");
  assert.ok(base);
});

test("each worktree of a turn has requests of its own", async t => {
  const { at, add, edit, commitIn, stop } = await folder(t);
  const names = ["x1", "x2", "x3", "x4", "x5"];
  for (const name of [...names, "y"]) await add("repo", name);
  await edit("y", at("repo", "y"));
  for (const name of names) await edit("x", at("repo", name));
  for (const name of names) {
    asksCommit(await stop("x"), at("repo", name));
    await commitIn(at("repo", name));
  }
  assert.equal(await stop("x"), "");
});

test("a place the turn comes back to is the newest of the session's places again", async t => {
  const { at, add, hook, mine } = await folder(t);
  const names = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9"];
  for (const name of names) await add("repo", name);
  for (const name of [...names.slice(0, 8), "p1", "p9"]) await hook("beforeTool", "x", { cwd: at("repo", name), tool: "Read" });
  const kept = (await mine("x")).places.map(place => place.worktree);
  assert.ok(kept.includes(at("repo", "p1")), "p1 was just used");
  assert.ok(!kept.includes(at("repo", "p2")), "p2 is the oldest");
});

test("a place the turn only measures is measured by its log alone", async t => {
  const { at, add, edit, commitIn, stop, turn, mine } = await folder(t);
  await add("repo", "x");
  await edit("x", at("repo", "x"));
  await commitIn(at("repo", "x"));
  assert.equal(await stop("x"), "");
  await turn("x");
  const place = (await mine("x")).turn.places.find(item => item.worktree === at("repo", "x"));
  assert.equal(place.measured, true);
  assert.ok(place.start.log, "its log is measured");
  assert.equal(place.start.uncommitted, null, "its files are read when the turn comes there");
});

test("a second tool call that read a place as measured keeps the first one's start", async t => {
  const { at, add, edit, commitIn, stop, turn, hook, idOf, root, base } = await folder(t);
  for (const name of ["x", "y", "z"]) await add("repo", name);
  await edit("y", at("repo", "y"));
  await edit("x", at("repo", "x"));
  await commitIn(at("repo", "x"));
  assert.equal(await stop("x"), "");
  await turn("x");
  // Two calls of one turn at once: the second read the place as only measured, then the first came
  // there and its tool changed a file before the second measured it.
  await noteToolCall({ root, clock: { now: () => new Date().toISOString() }, sessionId: await idOf("x"),
    cwd: at("repo", "x"), targets: [path.join(at("repo", "z"), "new.txt")], deadlineAt: Date.now() + 60_000,
    openSessions: async () => {
      await hook("beforeTool", "x", { cwd: at("repo", "x"), tool: "Edit" });
      await writeFile(path.join(at("repo", "x"), "shared.txt"), "x's next\n");
      return [];
    } });
  asksCommit(await stop("x"), at("repo", "x"));
  assert.ok(base);
});

test("a measured place worked in is measured while Git looks elsewhere for a place that does not answer", { skip: process.platform === "win32" && "no fifo" }, async t => {
  const { at, add, edit, commitIn, stop, turn, idOf, root, base } = await folder(t);
  for (const name of ["x", "y", "z"]) await add("repo", name);
  await edit("y", at("repo", "y"));
  await edit("x", at("repo", "x"));
  await commitIn(at("repo", "x"));
  assert.equal(await stop("x"), "");
  await turn("x");
  const link = path.join(at("repo", "z"), ".git"), kept = await readFile(link, "utf8");
  const gitdir = path.join(base, "slow-git");
  for (const dir of ["objects", "refs"]) await mkdir(path.join(gitdir, dir), { recursive: true });
  await promisify(execFile)("mkfifo", [path.join(gitdir, "HEAD")]);
  await writeFile(link, `gitdir: ${gitdir}\n`);
  await noteToolCall({ root, clock: { now: () => new Date().toISOString() }, sessionId: await idOf("x"),
    cwd: at("repo", "x"), targets: [path.join(at("repo", "z"), "new.txt")], deadlineAt: Date.now() + 6_000,
    openSessions: async () => [] }).catch(() => {});
  await writeFile(link, kept);
  await writeFile(path.join(at("repo", "x"), "shared.txt"), "x's next\n");
  asksCommit(await stop("x"), at("repo", "x"));
});

test("a measured place whose files were not read is measured at the next call there", { skip: process.platform === "win32" && "no fifo" }, async t => {
  const { at, add, edit, commitIn, stop, turn, hook, idOf, root, base } = await folder(t);
  for (const name of ["x", "y"]) await add("repo", name);
  await edit("y", at("repo", "y"));
  await edit("x", at("repo", "x"));
  await commitIn(at("repo", "x"));
  assert.equal(await stop("x"), "");
  await turn("x");
  const link = path.join(at("repo", "x"), ".git"), kept = await readFile(link, "utf8");
  const gitdir = path.join(base, "slow-git");
  for (const dir of ["objects", "refs"]) await mkdir(path.join(gitdir, dir), { recursive: true });
  await promisify(execFile)("mkfifo", [path.join(gitdir, "HEAD")]);
  await writeFile(link, `gitdir: ${gitdir}\n`);
  await noteToolCall({ root, clock: { now: () => new Date().toISOString() }, sessionId: await idOf("x"),
    cwd: at("repo", "x"), deadlineAt: Date.now() + 6_000, openSessions: async () => [] }).catch(() => {});
  await writeFile(link, kept);
  await hook("beforeTool", "x", { cwd: at("repo", "x"), tool: "Bash" });
  await writeFile(path.join(at("repo", "x"), "shared.txt"), "x's next\n");
  asksCommit(await stop("x"), at("repo", "x"));
});

test("a measured place whose log Git did not read at the turn's start is measured when the turn comes there", { skip: process.platform === "win32" && "no fifo" }, async t => {
  const { at, add, edit, commitIn, stop, hook, idOf, root, base, mine } = await folder(t);
  for (const name of ["x", "y"]) await add("repo", name);
  await edit("y", at("repo", "y"));
  await edit("x", at("repo", "x"));
  await commitIn(at("repo", "x"));
  const { period } = (await mine("x")).turn;
  assert.equal(await stop("x"), "");
  const log = (await promisify(execFile)("git", ["rev-parse", "--path-format=absolute", "--git-path", "logs/HEAD"],
    { cwd: at("repo", "x") })).stdout.trim();
  const kept = await readFile(log);
  await rm(log);
  await promisify(execFile)("mkfifo", [log]);
  await noteTurnStart({ root, clock: { now: () => new Date().toISOString() }, sessionId: await idOf("x"), period,
    cwd: base, deadlineAt: Date.now() + 4_000, openSessions: async () => [] }).catch(() => {});
  assert.equal((await mine("x")).turn.places.find(place => place.worktree.endsWith("repo-x"))?.start, null);
  await rm(log);
  await writeFile(log, kept);
  await hook("beforeTool", "x", { cwd: at("repo", "x"), tool: "Bash" });
  await writeFile(path.join(at("repo", "x"), "shared.txt"), "x's next\n");
  asksCommit(await stop("x"), at("repo", "x"));
});

test("a place a call comes to is measured while Git looks elsewhere for a place that does not answer", { skip: process.platform === "win32" && "no fifo" }, async t => {
  const { at, add, edit, stop, idOf, root, base } = await folder(t);
  for (const name of ["x", "y", "z"]) await add("repo", name);
  await edit("y", at("repo", "y"));
  const link = path.join(at("repo", "z"), ".git"), kept = await readFile(link, "utf8");
  const gitdir = path.join(base, "slow-git");
  for (const dir of ["objects", "refs"]) await mkdir(path.join(gitdir, dir), { recursive: true });
  await promisify(execFile)("mkfifo", [path.join(gitdir, "HEAD")]);
  await writeFile(link, `gitdir: ${gitdir}\n`);
  await noteToolCall({ root, clock: { now: () => new Date().toISOString() }, sessionId: await idOf("x"),
    cwd: at("repo", "x"), targets: [path.join(at("repo", "z"), "new.txt")], deadlineAt: Date.now() + 6_000,
    openSessions: async () => [] }).catch(() => {});
  await writeFile(link, kept);
  await writeFile(path.join(at("repo", "x"), "shared.txt"), "x's\n");
  asksCommit(await stop("x"), at("repo", "x"));
});

test("a worktree Git finds around an empty .git is noted before it is measured, so a peer there visits it", { skip: process.platform === "win32" && "no fifo" }, async t => {
  const { at, add, edit, hook, idOf, root, base, mine } = await folder(t);
  for (const name of ["x", "y", "z"]) await add("repo", name);
  await edit("y", at("repo", "y"));
  const nested = path.join(at("repo", "x"), "pkg");
  await mkdir(path.join(nested, ".git"), { recursive: true });
  const link = path.join(at("repo", "z"), ".git"), kept = await readFile(link, "utf8");
  const gitdir = path.join(base, "slow-git");
  for (const dir of ["objects", "refs"]) await mkdir(path.join(gitdir, dir), { recursive: true });
  await promisify(execFile)("mkfifo", [path.join(gitdir, "HEAD")]);
  await writeFile(link, `gitdir: ${gitdir}\n`);
  const placeX = async () => (await mine("x")).turn.places.find(place => place.worktree === at("repo", "x"));
  const call = noteToolCall({ root, clock: { now: () => new Date().toISOString() }, sessionId: await idOf("x"),
    cwd: nested, targets: [path.join(at("repo", "z"), "new.txt")], deadlineAt: Date.now() + 6_000,
    openSessions: async () => [] }).catch(() => {});
  for (const until = Date.now() + 2_000; await placeX() === undefined && Date.now() < until;) await delay(50);
  // A peer comes to the worktree while this call still waits for Git elsewhere.
  await hook("beforeTool", "y", { cwd: at("repo", "x"), tool: "Edit" });
  await call;
  await writeFile(link, kept);
  const noted = await placeX();
  assert.equal(noted?.visited, true);
  assert.ok(noted.start && !noted.pending, "the start Git read goes to the worktree it found");
  assert.equal((await mine("x")).turn.places.some(place => place.worktree === nested), false);
});

test("a measured place worked in under an empty .git is worked in", async t => {
  const { at, add, edit, commitIn, stop, turn, hook } = await folder(t);
  for (const name of ["x", "y"]) await add("repo", name);
  await edit("y", at("repo", "y"));
  await edit("x", at("repo", "x"));
  await commitIn(at("repo", "x"));
  assert.equal(await stop("x"), "");
  await turn("x");
  const nested = path.join(at("repo", "x"), "pkg");
  await mkdir(path.join(nested, ".git"), { recursive: true });
  await hook("beforeTool", "x", { cwd: nested, tool: "Bash" });
  await writeFile(path.join(at("repo", "x"), "shared.txt"), "x's next\n");
  asksCommit(await stop("x"), at("repo", "x"));
});

test("a measured place reached under an empty .git needs only its files read", { skip: process.platform === "win32" && "no fifo" }, async t => {
  const { at, add, edit, commitIn, stop, turn, idOf, root } = await folder(t);
  for (const name of ["x", "y"]) await add("repo", name);
  await edit("y", at("repo", "y"));
  await edit("x", at("repo", "x"));
  await commitIn(at("repo", "x"));
  assert.equal(await stop("x"), "");
  await turn("x");
  const nested = path.join(at("repo", "x"), "pkg");
  await mkdir(path.join(nested, ".git"), { recursive: true });
  // Its log, read at the turn's start, is a pipe nobody writes to while the call comes there.
  const log = (await promisify(execFile)("git", ["rev-parse", "--path-format=absolute", "--git-path", "logs/HEAD"],
    { cwd: at("repo", "x") })).stdout.trim();
  const kept = await readFile(log);
  await rm(log);
  await promisify(execFile)("mkfifo", [log]);
  await noteToolCall({ root, clock: { now: () => new Date().toISOString() }, sessionId: await idOf("x"),
    cwd: nested, deadlineAt: Date.now() + 4_000, openSessions: async () => [] }).catch(() => {});
  await rm(log);
  await writeFile(log, kept);
  await writeFile(path.join(at("repo", "x"), "shared.txt"), "x's next\n");
  asksCommit(await stop("x"), at("repo", "x"));
});

test("a place Git did not answer for is measured at the next tool call there", { skip: process.platform === "win32" && "no fifo" }, async t => {
  const { at, add, edit, stop, idOf, root, base, hook } = await folder(t);
  for (const name of ["x", "y", "z"]) await add("repo", name);
  await edit("y", at("repo", "y"));
  // Git waits for ever on a HEAD that is a pipe nobody writes to; then the worktree is itself again.
  const link = path.join(at("repo", "z"), ".git"), kept = await readFile(link, "utf8");
  const gitdir = path.join(base, "slow-git");
  for (const dir of ["objects", "refs"]) await mkdir(path.join(gitdir, dir), { recursive: true });
  await promisify(execFile)("mkfifo", [path.join(gitdir, "HEAD")]);
  await writeFile(link, `gitdir: ${gitdir}\n`);
  await noteToolCall({ root, clock: { now: () => new Date().toISOString() }, sessionId: await idOf("x"),
    cwd: at("repo", "z"), deadlineAt: Date.now() + 1_500, openSessions: async () => [] }).catch(() => {});
  await writeFile(link, kept);
  // The same directory again, writing nowhere: no call is taken for one already noted.
  await hook("beforeTool", "x", { cwd: at("repo", "z"), tool: "Bash" });
  await writeFile(path.join(at("repo", "z"), "shared.txt"), "x's\n");
  asksCommit(await stop("x"), at("repo", "z"));
});

test("a place whose log Git did not read is measured at the next tool call there", { skip: process.platform === "win32" && "no fifo" }, async t => {
  const { at, add, edit, stop, idOf, root, hook, mine } = await folder(t);
  for (const name of ["x", "y", "z"]) await add("repo", name);
  await edit("y", at("repo", "y"));
  // Git finds the worktree and its branch, then waits for ever on a log that is a pipe nobody writes to.
  const log = (await promisify(execFile)("git", ["rev-parse", "--path-format=absolute", "--git-path", "logs/HEAD"],
    { cwd: at("repo", "z") })).stdout.trim();
  const kept = await readFile(log);
  await rm(log);
  await promisify(execFile)("mkfifo", [log]);
  await noteToolCall({ root, clock: { now: () => new Date().toISOString() }, sessionId: await idOf("x"),
    cwd: at("repo", "z"), deadlineAt: Date.now() + 6_000, openSessions: async () => [] }).catch(() => {});
  const noted = (await mine("x")).turn.places.find(place => place.worktree.endsWith("repo-z"));
  assert.ok(noted.commonDir !== null && noted.pending, "what Git found is published while the log waits");
  await rm(log);
  await writeFile(log, kept);
  await hook("beforeTool", "x", { cwd: at("repo", "z"), tool: "Bash" });
  await writeFile(path.join(at("repo", "z"), "shared.txt"), "x's\n");
  asksCommit(await stop("x"), at("repo", "z"));
});

test("a second call that read a place as not yet measured keeps the start another call took", { skip: process.platform === "win32" && "no fifo" }, async t => {
  const { at, add, edit, stop, idOf, root, base, hook } = await folder(t);
  for (const name of ["x", "y", "z", "w"]) await add("repo", name);
  await edit("y", at("repo", "y"));
  const link = path.join(at("repo", "z"), ".git"), kept = await readFile(link, "utf8");
  const gitdir = path.join(base, "slow-git");
  for (const dir of ["objects", "refs"]) await mkdir(path.join(gitdir, dir), { recursive: true });
  await promisify(execFile)("mkfifo", [path.join(gitdir, "HEAD")]);
  await writeFile(link, `gitdir: ${gitdir}\n`);
  const call = (cwd, extra) => noteToolCall({ root, clock: { now: () => new Date().toISOString() }, cwd,
    sessionId: undefined, deadlineAt: Date.now() + 1_500, openSessions: async () => [], ...extra });
  await call(at("repo", "z"), { sessionId: await idOf("x") }).catch(() => {});
  await writeFile(link, kept);
  // Two calls at once: the second read the place as not yet measured; the first measured it and its
  // tool changed a file there before the second measured it.
  await call(at("repo", "z"), { sessionId: await idOf("x"), deadlineAt: Date.now() + 60_000,
    targets: [path.join(at("repo", "w"), "new.txt")], openSessions: async () => {
      await hook("beforeTool", "x", { cwd: at("repo", "z"), tool: "Edit", targets: [path.join(at("repo", "z"), "shared.txt")] });
      await writeFile(path.join(at("repo", "z"), "shared.txt"), "x's\n");
      return [];
    } });
  asksCommit(await stop("x"), at("repo", "z"));
});
