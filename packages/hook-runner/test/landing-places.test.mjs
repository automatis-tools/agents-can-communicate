import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { writeLandingEnabled } from "../../cli/src/landing-settings.mjs";
import { noteTurnStart } from "../src/landing.mjs";
import { OLD_GIT, landings, repository } from "./landing-fixture.mjs";

// Where a session works: only a turn at home, the checkout of the session's first turn, is judged.
async function room(t) {
  const fixture = await repository(t);
  const { base, repo, git, hook, turn } = fixture;
  const opened = await hook("sessionStart", "x", { cwd: base });
  await writeLandingEnabled(opened.service.store.root, true);
  const at = name => path.join(base, `added-${name}`);
  for (const name of ["x", "y"]) await turn(name, { cwd: base });
  const add = name => git(repo, "worktree", "add", "-q", "-b", `added-${name}`, at(name), "main");
  const write = name => writeFile(path.join(at(name), "shared.txt"), `${name}\n`);
  // Opened above the repository, these sessions are in a workspace of their own.
  const state = async () => JSON.parse(await readFile(path.join(opened.service.store.root, "landing", "state.json"), "utf8"));
  return { ...fixture, state, at, add, write, tool: (name, cwd = at(name)) => hook("beforeTool", name, { cwd }),
    stop: name => fixture.stop(name, { cwd: at(name) }) };
}

test("sessions opened above the repository are never held, and land nothing", async t => {
  const { git, at, add, tool, write, stop, state } = await room(t);
  for (const name of ["x", "y"]) {
    await add(name);
    await tool(name);
    await write(name);
  }
  assert.equal(await stop("x"), "");
  await git(at("x"), "commit", "-q", "-a", "-m", "x");
  assert.equal(await stop("x"), "");
  await git(at("y"), "commit", "-q", "-a", "-m", "y");
  assert.equal(await stop("y"), "");
  assert.deepEqual(landings(await state()), []);
});

test("a peer last seen above the repository may work in it", async t => {
  const { base, hook, write, stop } = await repository(t);
  await hook("beforeTool", "b", { cwd: base });
  await write("a", "shared.txt", "ONE\n");
  assert.match(await stop("a"), /Commit your work/);
});

test("a turn that works away from home asks for nothing and lands nothing", async t => {
  const { base, hook, turn, write, commit, stop, state } = await repository(t);
  await write("a", "shared.txt", "ONE\n");
  await commit("a");
  await hook("beforeTool", "a", { cwd: base });
  await write("a", "other.txt", "a's\n");
  assert.equal(await stop("a"), "");
  assert.deepEqual(landings(await state()), []);
  // The next turn at home is judged again; what the turn away left is not its work.
  await turn("a");
  assert.equal(await stop("a"), "");
  await turn("a");
  await write("a", "shared.txt", "uno\n");
  assert.match(await stop("a"), /Commit your work/);
});

test("a turn that ends away from home asks for nothing", async t => {
  const { base, write, stop } = await repository(t);
  await write("a", "shared.txt", "ONE\n");
  assert.equal(await stop("a", { cwd: base }), "");
});

test("a turn that starts where no directory is any more is not judged by the one before", async t => {
  const { base, root, write, stop, state, turn } = await repository(t);
  const [sessionId, { turn: { period } }] = Object.entries((await state()).sessions)
    .find(([, item]) => item.home?.checkout?.endsWith("a"));
  await write("a", "shared.txt", "the user's edit between two turns\n");
  await noteTurnStart({ root, clock: { now: () => new Date().toISOString(), monotonic: () => performance.now() },
    sessionId, period, deadlineAt: Date.now() + 60_000, cwd: path.join(base, "gone"), openSessions: async () => [] });
  assert.equal(await stop("a"), "");
  await turn("a");
  await write("a", "shared.txt", "ONE\n");
  assert.match(await stop("a"), /Commit your work/);
});

test("a worktree whose name ends in a space is not taken for its neighbour", { skip: process.platform === "win32" }, async t => {
  const { base, repo, git, turn, stop, hook, side } = await repository(t);
  const [spaced, plain] = [path.join(base, "w "), path.join(base, "w")];
  await git(repo, "worktree", "add", "-q", "-b", "spaced", spaced, "main");
  await git(repo, "worktree", "add", "-q", "-b", "plain", plain, "main");
  await turn("s", { cwd: spaced });
  await writeFile(path.join(plain, "shared.txt"), "somebody else's\n");
  assert.equal(await stop("s", { cwd: spaced }), "");
  await turn("s", { cwd: spaced });
  await writeFile(path.join(spaced, "shared.txt"), "ONE\n");
  assert.match(await stop("s", { cwd: spaced }), /Commit your work/);
  await hook("sessionEnd", "s", { cwd: side.a });
});

test("a submodule's own programs are not run either", { skip: OLD_GIT }, async t => {
  const { base, repo, side, git, turn, stop } = await repository(t);
  const ran = path.join(base, "ran");
  const sub = path.join(side.b, "sub");
  await mkdir(sub);
  await git(sub, "init", "-q", "-b", "main");
  const ids = [];
  for (const text of ["1", "2", "3"]) {
    await writeFile(path.join(sub, "file.txt"), `${text}\n`);
    await git(sub, "add", "-A");
    await git(sub, "commit", "-q", "-m", text);
    ids.push(await git(sub, "rev-parse", "HEAD"));
  }
  const point = async (name, id) => {
    await git(side[name], "update-index", "--add", "--cacheinfo", `160000,${id},sub`);
    await git(side[name], "commit", "-q", "-m", "submodule");
  };
  await point("b", ids[0]);
  await git(side.a, "merge", "-q", "--ff-only", "side-b");
  for (const name of ["a", "b"]) await turn(name);
  await git(repo, "update-ref", "refs/remotes/origin/main", "main");
  await git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  await git(repo, "config", "diff.submodule", "diff");
  const spy = path.join(base, "spy").replaceAll("\\", "/");
  await writeFile(spy, `#!/bin/sh\n: > "${ran.replaceAll("\\", "/")}"\n`, { mode: 0o755 });
  await git(sub, "config", "diff.external", spy);
  await point("a", ids[1]);
  await stop("a");
  await point("b", ids[2]);
  assert.match(await stop("b"), /git merge/);
  await assert.rejects(readFile(ran), { code: "ENOENT" });
  await git(side.b, "diff", "--no-ext-diff", "HEAD~1", "HEAD");
  await readFile(ran);
});

test("reading a repository runs none of its programs and writes nothing to it", { skip: OLD_GIT }, async t => {
  const { base, repo, side, git, hook, turn, write, commit, stop, state } = await repository(t);
  const ran = path.join(base, "ran");
  await mkdir(ran);
  // With a remote's default branch, ACC also compares the text of the changes.
  await git(repo, "update-ref", "refs/remotes/origin/main", "main");
  await git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  const spy = name => `node -e "require('fs').writeFileSync(process.argv[1], '')" "${path.join(ran, name).replaceAll("\\", "/")}"`;
  await writeFile(path.join(repo, ".git", "info", "attributes"), "*.txt filter=own diff=own merge=own\n");
  // This setting takes a file, not a command line.
  const gpg = path.join(base, "gpg").replaceAll("\\", "/");
  await writeFile(gpg, `#!/bin/sh\n${spy("gpg")}\n`, { mode: 0o755 });
  const objects = async () => (await readdir(path.join(repo, ".git", "objects"), { recursive: true })).sort();
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  await commit("a");
  await write("b", "other.txt", "changed\n");
  await commit("b");
  // Git checks a signature only where a commit has one.
  const signed = path.join(base, "signed");
  await writeFile(signed, (await git(side.b, "cat-file", "commit", "HEAD")).replace("\n\n",
    "\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\n"));
  await git(side.b, "reset", "-q", "--hard", await git(side.b, "hash-object", "-t", "commit", "-w", signed));
  for (const [key, value] of [["core.fsmonitor", spy("fsmonitor")], ["filter.own.clean", spy("clean")],
    ["filter.own.process", spy("process")], ["filter.own.required", "true"], ["diff.own.textconv", spy("textconv")],
    ["diff.own.command", spy("diff")], ["diff.external", spy("external")], ["merge.own.driver", spy("merge")],
    ["log.showSignature", "true"], ["gpg.program", gpg]]) await git(repo, "config", key, value);
  await write("b", "shared.txt", "uno\ntwo\nthree\n");
  const before = await objects();
  await stop("a");
  // A turn's start reads the worktree too.
  await turn("a");
  assert.match(await stop("b"), /git merge/);
  assert.equal(landings(await state()).length, 1);
  assert.deepEqual(await readdir(ran), []);
  assert.deepEqual(await objects(), before);
  // The fixture's traps are real: the same reading command without ACC's settings springs one.
  await git(side.b, "status", "--porcelain").catch(() => {});
  assert.notDeepEqual(await readdir(ran), []);
});

test("a first turn under an empty .git is at home in the worktree around it", async t => {
  const { base, repo, side, git, hook, turn, write, commit, stop, state } = await repository(t);
  side.c = path.join(base, "c");
  await git(repo, "worktree", "add", "-q", "-b", "side-c", side.c);
  await mkdir(path.join(side.c, "pkg", ".git"), { recursive: true });
  await hook("sessionStart", "c", { cwd: path.join(side.c, "pkg") });
  await turn("c", { cwd: path.join(side.c, "pkg") });
  assert.equal(await stop("c", { cwd: path.join(side.c, "pkg") }), "");
  await turn("c");
  await write("c", "other.txt", "c's\n");
  const own = await commit("c");
  assert.equal(await stop("c"), "");
  assert.deepEqual(landings(await state()).filter(item => item.branch.endsWith("side-c")).map(item => item.commits), [[own]]);
});

test("a first turn whose home Git widened is not judged: guests were looked for in less", async t => {
  const { base, repo, side, git, hook, turn, write, stop } = await repository(t);
  side.c = path.join(base, "c");
  await git(repo, "worktree", "add", "-q", "-b", "side-c", side.c);
  await mkdir(path.join(side.c, "pkg", ".git"), { recursive: true });
  // b works at the worktree's top, outside the directory that only looks like a checkout.
  await hook("beforeTool", "b", { cwd: side.c });
  await hook("sessionStart", "c", { cwd: path.join(side.c, "pkg") });
  await turn("c", { cwd: path.join(side.c, "pkg") });
  await write("c", "other.txt", "b's\n");
  // b is back at home before c's turn ends: only how the turn began can tell.
  await hook("beforeTool", "b");
  assert.equal(await stop("c", { cwd: path.join(side.c, "pkg") }), "");
});

