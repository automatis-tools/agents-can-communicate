import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { createGitProbe, hermeticEnv, installedGit } from "../src/git-probe.mjs";
import { discoverWorkspace } from "../src/workspace-discovery.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

const execFileAsync = promisify(execFile);

async function gitRepository(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-git-")));
  t.after(() => removeFixture(root));
  const main = path.join(root, "main");
  await mkdir(main);
  const run = args => execFileAsync("git", args, { cwd: main, env: hermeticEnv() });
  await run(["init", "--quiet", "--initial-branch=main"]);
  await run(["config", "user.email", "discovery@example.invalid"]);
  await run(["config", "user.name", "Discovery Test"]);
  await run(["commit", "--quiet", "--allow-empty", "-m", "fixture"]);
  return { root, main, run };
}

test("hermeticEnv drops every inherited git variable", () => {
  const environment = hermeticEnv({ GIT_DIR: "/elsewhere/.git", GIT_WORK_TREE: "/elsewhere",
    PATH: "/usr/bin", HOME: "/home/example" });

  assert.deepEqual(Object.keys(environment).sort(), ["HOME", "PATH"]);
});

test("on Windows the probe runs the Git that PATH installs, never one named relative to a checkout", async () => {
  const git = "C:\\Program Files\\Git\\cmd\\git.exe";
  const exists = async file => !file.startsWith("C:\\none");
  const unsafe = [".", "tools", "\\tools", "/tools", "C:tools", "C:"].join(";");
  for (const entry of ["C:\\Program Files\\Git\\cmd", '"C:\\Program Files\\Git\\cmd"']) {
    assert.equal(await installedGit({ platform: "win32", exists, env: { Path: `${unsafe};C:\\none;${entry}` } }), git);
  }
  assert.equal(await installedGit({ platform: "win32", exists, env: { Path: "\\\\host\\git" } }),
    "\\\\host\\git\\git.exe");
  await assert.rejects(installedGit({ platform: "win32", exists, env: { Path: unsafe } }), { code: "ENOENT" });
  assert.equal(await installedGit({ platform: "linux" }), "git");
});

test("a Git lookup that outlasts the deadline starts no Git", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000 });
  const looking = Promise.withResolvers();
  const probe = createGitProbe({ deadlineAt: 1_100,
    locateGit: () => { looking.resolve(); return new Promise(() => {}); } });
  const answer = assert.rejects(probe({ cwd: import.meta.dirname }), /deadline expired/);
  await looking.promise;
  t.mock.timers.tick(100);
  await answer;
});

test("a git.exe inside the checkout does not run", { skip: process.platform !== "win32" }, async t => {
  const { main } = await gitRepository(t);
  // Any other program fails or prints something else when it gets Git's arguments.
  await copyFile(path.join(process.env.SystemRoot, "System32", "where.exe"), path.join(main, "git.exe"));
  const found = await createGitProbe()({ cwd: main });
  assert.equal(found.branch, "main");
});

test("the probe describes the workspace at cwd, not an ambient GIT_DIR", async t => {
  const { root, main } = await gitRepository(t);
  const decoy = path.join(root, "decoy.git");
  await mkdir(decoy);
  const previous = process.env.GIT_DIR;
  process.env.GIT_DIR = decoy;
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = previous;
  });

  const probed = await createGitProbe()({ cwd: main });

  assert.equal(probed.worktreeRoot, main);
  assert.equal(probed.commonDir, path.join(main, ".git"));
  assert.equal(probed.branch, "main");
});

test("two real worktrees discover one workspace identity", async t => {
  const { root, main, run } = await gitRepository(t);
  const linked = path.join(root, "linked");
  await run(["worktree", "add", "--quiet", "-b", "topic", linked]);
  const gitProbe = createGitProbe();

  const first = await discoverWorkspace({ cwd: main, env: {}, gitProbe });
  const second = await discoverWorkspace({ cwd: linked, env: {}, gitProbe });

  assert.equal(first.source, "git");
  assert.equal(first.id, second.id);
  assert.notEqual(first.git.worktreeRoot, second.git.worktreeRoot);
  assert.equal(second.git.branch, "topic");
});

test("a directory that is not a repository yields no Git enrichment", async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-plain-")));
  t.after(() => removeFixture(root));

  const descriptor = await discoverWorkspace({ cwd: root, env: {},
    gitProbe: createGitProbe() });

  assert.equal(descriptor.source, "directory");
  assert.equal("git" in descriptor, false);
});
