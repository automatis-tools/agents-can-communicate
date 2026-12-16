import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { nodeDirectory, pathWithoutClients } from "../helpers/path-without-clients.mjs";
import { removeFixture } from "../helpers/fixture-cleanup.mjs";

test("a PATH for a throwaway home hides real clients and keeps this Node first", async t => {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "acc-path-clients-")));
  t.after(() => removeFixture(base));
  const clients = path.join(base, "clients");
  const tools = path.join(base, "tools");
  await mkdir(clients);
  await mkdir(tools);
  await writeFile(path.join(clients, "codex"), "");

  const entries = pathWithoutClients({ PATH: [clients, tools].join(path.delimiter) }).split(path.delimiter);

  assert.equal(await realpath(path.join(entries[0], path.basename(process.execPath))),
    await realpath(process.execPath));
  assert.equal(entries.includes(clients), false);
  assert.equal(entries.includes(tools), true);
});

test("this Node is taken from a directory with no client when its own has one",
  { skip: process.platform === "win32" && "a link needs a privilege there" }, async t => {
    const base = await realpath(await mkdtemp(path.join(tmpdir(), "acc-node-directory-")));
    t.after(() => removeFixture(base));
    const [own, other, links] = ["own", "other", "links"].map(name => path.join(base, name));
    await Promise.all([own, other, links].map(directory => mkdir(directory)));
    const execPath = path.join(own, "node");
    await writeFile(execPath, "");
    await writeFile(path.join(other, "node"), "another Node");
    await symlink(execPath, path.join(links, "node"));
    const env = { PATH: [own, other, links].join(path.delimiter) };

    assert.equal(nodeDirectory(env, { execPath }), own, "no client beside it");
    await writeFile(path.join(own, "codex"), "");
    assert.equal(nodeDirectory(env, { execPath }), links);
    // Started without the runner, with no such directory on PATH.
    for (const PATH of [own, "", undefined]) {
      const made = nodeDirectory({ PATH }, { execPath });
      assert.deepEqual(await readdir(made), ["node"]);
      assert.equal(await realpath(path.join(made, "node")), execPath);
    }
  });

test("a PATH for a throwaway home keeps the tools beside a client", async t => {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "acc-path-tools-")));
  t.after(() => removeFixture(base));
  for (const name of ["codex", "git"]) await writeFile(path.join(base, name), "");
  const entries = pathWithoutClients({ PATH: ["", base, "relative"].join(path.delimiter) }).split(path.delimiter);
  assert.equal(entries.every(entry => path.isAbsolute(entry)), true);
  assert.equal(entries.includes(base), false);
  // Windows cannot link what is left, and leaves the directory out.
  if (process.platform !== "win32") assert.deepEqual(await readdir(entries[1]), ["git"]);
});
