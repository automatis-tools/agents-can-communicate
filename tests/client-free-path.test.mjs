import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { clientCommands, clientFreePath, withoutClients } from "../scripts/client-free-path.mjs";
import { removeFixture } from "./helpers/fixture-cleanup.mjs";

const run = promisify(execFile);
const skip = process.platform === "win32" && "Windows keeps its PATH: a link needs a privilege there";
const join = (...entries) => entries.join(path.delimiter);

async function fixture(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-client-free-path-")));
  t.after(() => removeFixture(root));
  const command = async (directory, name, body = `printf '%s' ${name}`) => {
    await mkdir(path.join(root, directory), { recursive: true });
    await writeFile(path.join(root, directory, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return path.join(root, directory);
  };
  return { root, command, links: path.join(root, "links") };
}

test("the clients are the commands the adapters start", async () => {
  assert.deepEqual((await clientCommands()).sort(),
    ["agy", "claude", "codex", "gemini", "grok", "kimi", "pi"]);
});

test("a directory loses its client and keeps its other commands, in its place", { skip }, async t => {
  const f = await fixture(t);
  const first = await f.command("first", "early");
  const shared = await f.command("shared", "codex");
  await f.command("shared", "tool");
  const last = await f.command("last", "tool", "printf shadowed");
  const missing = path.join(f.root, "missing");

  const entries = (await clientFreePath(join(first, shared, missing, "", last, shared),
    { commands: ["claude", "codex"], links: f.links })).split(path.delimiter);

  assert.deepEqual(entries, [first, entries[1], missing, "", last, entries[1]]);
  assert.equal(path.dirname(entries[1]), f.links);
  assert.deepEqual(await readdir(entries[1]), ["tool"]);
  const env = { PATH: entries.join(path.delimiter) };
  assert.equal((await run("tool", [], { env })).stdout, "tool", "an earlier directory still wins");
  await assert.rejects(run("codex", [], { env }), { code: "ENOENT" });
  assert.deepEqual((await readdir(shared)).sort(), ["codex", "tool"], "the real directory is unchanged");
});

test("a PATH without a client stays as it is, and nothing is created for it", { skip }, async t => {
  const f = await fixture(t);
  const searchPath = join(await f.command("one", "node"), await f.command("two", "git"));
  assert.equal(await clientFreePath(searchPath, { commands: ["codex"], links: f.links }), searchPath);
  assert.equal((await readdir(f.root)).includes("links"), false);
});

// npm's layout: bin/npm is a relative link to a script that loads its neighbours.
test("a command that is itself a relative link still finds its own files", { skip }, async t => {
  const f = await fixture(t);
  const bin = await f.command("bin", "codex");
  const lib = path.join(f.root, "lib/node_modules/npm/bin");
  await mkdir(lib, { recursive: true });
  await writeFile(path.join(lib, "version.cjs"), "module.exports = '1.2.3';");
  await writeFile(path.join(lib, "npm-cli.js"),
    "#!/usr/bin/env node\nprocess.stdout.write(require('./version.cjs'));\n", { mode: 0o755 });
  await symlink("../lib/node_modules/npm/bin/npm-cli.js", path.join(bin, "npm"));
  await symlink(process.execPath, path.join(bin, "node"));

  const searchPath = await clientFreePath(bin, { commands: ["codex"], links: f.links });

  assert.notEqual(searchPath, bin);
  const env = { PATH: join(searchPath, "/usr/bin", "/bin") };
  assert.equal((await run("npm", [], { env })).stdout, "1.2.3");
});

test("only PATH changes, and Windows and a run that asks for real clients keep theirs", { skip }, async t => {
  const f = await fixture(t);
  const env = { PATH: await f.command("bin", "claude"), KEEP: "1" };
  const changed = await withoutClients(env, { links: f.links });
  assert.deepEqual(changed, { KEEP: "1", PATH: path.join(f.links, "0") });
  assert.equal(await withoutClients(env, { links: f.links, platform: "win32" }), env);
  const asked = { ...env, ACC_REAL_CLIENTS: "1" };
  assert.equal(await withoutClients(asked, { links: f.links }), asked);
});
