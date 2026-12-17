import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { writeLandingEnabled } from "../../cli/src/landing-settings.mjs";
import { noteTurnStart } from "../src/landing.mjs";
import { landings, repository } from "./landing-fixture.mjs";

// Where a session works: sessions open above a repository, move during a turn and add worktrees.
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

test("sessions opened above the repository commit, land and merge in worktrees they moved to", async t => {
  const { git, at, add, tool, write, stop } = await room(t);
  for (const name of ["x", "y"]) {
    await add(name);
    await tool(name);
    await write(name);
  }
  assert.match(await stop("x"), /Commit your work/);
  await git(at("x"), "commit", "-q", "-a", "-m", "x");
  assert.equal(await stop("x"), "");
  assert.match(await stop("y"), /git merge/);
});

test("a peer whose place is not known yet may be in this repository", async t => {
  const { add, tool, write, stop } = await room(t);
  await add("x");
  await tool("x");
  await write("x");
  // y never called a tool where ACC could see it.
  assert.match(await stop("x"), /Commit your work/);
});

test("what a worktree held before the session's first tool call there is somebody else's", async t => {
  const { git, at, add, tool, write, stop } = await room(t);
  // Both are new in this turn, and a person left a file in each.
  for (const name of ["x", "y"]) {
    await add(name);
    await write(name);
  }
  assert.equal(await stop("y"), "", "a worktree ACC never saw the session in");
  await tool("x");
  assert.equal(await stop("x"), "");
  await tool("y");
  await git(at("y"), "commit", "-q", "-a", "-m", "y");
  await stop("y");
  assert.equal(await stop("x"), "");
  await writeFile(path.join(at("x"), "shared.txt"), "now the session changed it too\n");
  assert.match(await stop("x"), /git merge/);
});

test("a commit made in a worktree before the session came there is not its own", async t => {
  const { git, at, add, tool, write, stop, state } = await room(t);
  for (const name of ["x", "y"]) {
    await add(name);
    await write(name);
    await git(at(name), "commit", "-q", "-a", "-m", "the user's");
  }
  await tool("x");
  for (const name of ["x", "y"]) assert.equal(await stop(name), "");
  assert.deepEqual(landings(await state()), []);
});

test("a directory that becomes a worktree during the turn is seen then", async t => {
  const { at, add, turn, tool, write, stop } = await room(t);
  await mkdir(at("x"));
  await turn("x", { cwd: at("x") });
  await tool("x");
  await add("x");
  await tool("x");
  await write("x");
  assert.match(await stop("x"), /Commit your work/);
});

test("a session that went back is where it was last seen", async t => {
  const { base, side, hook, turn, write, stop } = await repository(t);
  await turn("c", { cwd: side.b });
  await hook("sessionEnd", "b");
  await write("a", "shared.txt", "ONE\n");
  await hook("beforeTool", "c", { cwd: side.a });
  assert.equal(await stop("a"), "", "c works in a's worktree now, so the edit may be its own");
  // Elsewhere in the repository, or outside Git: not here any more.
  for (const cwd of [side.b, base]) {
    await hook("beforeTool", "c", { cwd: side.a });
    assert.equal(await stop("a"), "");
    await turn("a");
    await hook("beforeTool", "c", { cwd });
    await write("a", "shared.txt", `${cwd}\n`);
    assert.match(await stop("a"), /Commit your work/);
  }
});

test("a turn whose start could not be read is not judged by the one before", async t => {
  const { base, root, write, stop, state, turn } = await repository(t);
  const session = async () => Object.entries((await state()).sessions)
    .find(([, item]) => item.place?.worktree?.endsWith("a"))[0];
  const sessionId = await session();
  await write("a", "shared.txt", "the user's edit between two turns\n");
  await assert.rejects(noteTurnStart({ root, clock: { now: () => new Date().toISOString(), monotonic: () => performance.now() },
    sessionId, deadlineAt: Date.now() + 60_000, cwd: path.join(base, "gone") }));
  assert.equal(await stop("a"), "");
  await turn("a");
  await write("a", "shared.txt", "ONE\n");
  assert.match(await stop("a"), /Commit your work/);
});

test("commits of an earlier turn still count after the session moved", async t => {
  const { git, at, add, tool, write, stop, hook } = await room(t);
  await add("x");
  await tool("x");
  await write("x");
  await git(at("x"), "commit", "-q", "-a", "-m", "x");
  await stop("x");
  await add("y");
  await tool("y");
  await write("y");
  await git(at("y"), "commit", "-q", "-a", "-m", "y");
  assert.match(await stop("y"), /git merge/);
  await hook("beforeTurn", "y", { cwd: at("y") });
  await writeFile(path.join(at("y"), "third.txt"), "y\n");
  assert.match(await stop("y"), /git merge/);
});

test("a commit in a worktree the session left lands when it comes back, also after another turn", async t => {
  const { git, hook, at, add, tool, turn, write, stop, state } = await room(t);
  await add("x");
  await add("y");
  await tool("x");
  await write("x");
  await git(at("x"), "commit", "-q", "-a", "-m", "x");
  await tool("x", at("y"));
  // The user interrupts. The next turn begins and ends in the other worktree.
  await turn("x", { cwd: at("y") });
  assert.equal((await hook("turnEnd", "x", { cwd: at("y") })).stdout, "");
  await turn("x", { cwd: at("x") });
  assert.equal(await stop("x"), "");
  assert.deepEqual(landings(await state()).map(item => item.commit), [await git(at("x"), "rev-parse", "HEAD")]);
});

test("a commit made in a worktree while the session was away is not its own", async t => {
  const { git, at, add, tool, turn, write, stop, state } = await room(t);
  for (const name of ["x", "y"]) await add(name);
  await tool("x");
  await tool("x", at("y"));
  await write("x");
  await git(at("x"), "commit", "-q", "-a", "-m", "the user's");
  // It comes back, only reads, and leaves again; the next turn asks a question here.
  for (const place of ["x", "y"]) await tool("x", at(place));
  await turn("x", { cwd: at("x") });
  assert.equal(await stop("x"), "");
  assert.deepEqual(landings(await state()), []);
});

test("what a session left uncommitted is still its own when it comes back", async t => {
  const { at, add, tool, write, stop } = await room(t);
  for (const name of ["x", "y"]) await add(name);
  await tool("x");
  await write("x");
  for (const place of ["y", "x"]) await tool("x", at(place));
  assert.match(await stop("x"), /Commit your work/);
});

test("a session's commit is its own on another branch it brings it to", async t => {
  const { git, hook, at, add, tool, write, stop } = await room(t);
  for (const name of ["x", "y", "z"]) await add(name);
  await tool("y");
  await write("y");
  await git(at("y"), "commit", "-q", "-a", "-m", "y");
  await stop("y");
  await tool("x");
  await write("x");
  await git(at("x"), "commit", "-q", "-a", "-m", "x");
  await tool("x", at("z"));
  await git(at("z"), "merge", "-q", "--ff-only", "added-x");
  await writeFile(path.join(at("z"), "other.txt"), "changed\n");
  await git(at("z"), "commit", "-q", "-a", "-m", "z");
  const { stdout } = await hook("turnEnd", "x", { cwd: at("z") });
  assert.match(stdout, /git merge/, "this branch and the peer's do conflict");
});

test("a session goes on after the worktree it left is removed", async t => {
  const { repo, git, at, add, tool, write, stop } = await room(t);
  for (const name of ["x", "y"]) await add(name);
  await tool("x", at("y"));
  await git(repo, "worktree", "remove", "--force", at("y"));
  await tool("x");
  await write("x");
  assert.match(await stop("x"), /Commit your work/);
});

test("a worktree whose name ends in a space is not taken for its neighbour", { skip: process.platform === "win32" }, async t => {
  const { base, repo, git, turn, stop, hook, side } = await repository(t);
  const [spaced, plain] = [path.join(base, "w "), path.join(base, "w")];
  await git(repo, "worktree", "add", "-q", "-b", "spaced", spaced, "main");
  await git(repo, "worktree", "add", "-q", "-b", "plain", plain, "main");
  await turn("s", { cwd: spaced });
  await writeFile(path.join(plain, "shared.txt"), "somebody else's\n");
  assert.equal(await stop("s", { cwd: spaced }), "");
  await writeFile(path.join(spaced, "shared.txt"), "ONE\n");
  assert.match(await stop("s", { cwd: spaced }), /Commit your work/);
  await hook("sessionEnd", "s", { cwd: side.a });
});

test("a submodule's own programs are not run either", async t => {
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

test("reading a repository runs none of its programs and writes nothing to it", async t => {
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
  await hook("beforeTool", "a", { cwd: side.a });
  await turn("a");
  await stop("a");
  assert.match(await stop("b"), /git merge/);
  assert.equal(landings(await state()).length, 1);
  assert.deepEqual(await readdir(ran), []);
  assert.deepEqual(await objects(), before);
  // The fixture's traps are real: the same reading command without ACC's settings springs one.
  await git(side.b, "status", "--porcelain").catch(() => {});
  assert.notDeepEqual(await readdir(ran), []);
});
