import assert from "node:assert/strict";
import { mkdir, readdir, writeFile } from "node:fs/promises";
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
  return { ...fixture, at, add, write, tool: (name, cwd = at(name)) => hook("beforeTool", name, { cwd }),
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
  await git(at("y"), "commit", "-q", "-a", "-m", "y");
  await stop("y");
  assert.equal(await stop("x"), "");
  await writeFile(path.join(at("x"), "shared.txt"), "now the session changed it too\n");
  assert.match(await stop("x"), /git merge/);
});

test("a session that went back is where it was last seen", async t => {
  const { side, hook, turn, write, stop } = await repository(t);
  await turn("c", { cwd: side.b });
  await hook("sessionEnd", "b");
  await write("a", "shared.txt", "ONE\n");
  await hook("beforeTool", "c", { cwd: side.a });
  assert.equal(await stop("a"), "", "c works in a's worktree now, so the edit may be its own");
  await hook("beforeTool", "c", { cwd: side.b });
  assert.match(await stop("a"), /Commit your work/);
});

test("a turn whose start could not be read is not judged by the one before", async t => {
  const { base, root, write, stop, state, turn } = await repository(t);
  const session = async () => Object.entries((await state()).sessions)
    .find(([, item]) => item.turn?.place?.endsWith("a"))[0];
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

test("reading a repository runs none of its programs and writes nothing to it", async t => {
  const { base, repo, side, git, turn, write, commit, stop, state } = await repository(t);
  const ran = path.join(base, "ran");
  await mkdir(ran);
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
