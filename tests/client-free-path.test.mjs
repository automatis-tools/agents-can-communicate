import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readlink, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { ADAPTER_IDS, loadAdapters } from "../packages/cli/src/adapter-catalog.mjs";
import { npmCli } from "../packages/cli/src/managed-runtime/download.mjs";
import { CLIENT_COMMANDS, clientFreePath, holdsClient, withoutClients } from "../scripts/client-free-path.mjs";
import { removeFixture } from "./helpers/fixture-cleanup.mjs";
import { nodeDirectory } from "./helpers/path-without-clients.mjs";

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
  const adapters = Object.values(await loadAdapters(ADAPTER_IDS));
  assert.equal(adapters.length, ADAPTER_IDS.length);
  assert.deepEqual([...CLIENT_COMMANDS].sort(), adapters.map(adapter => adapter.client.command).sort());
});

test("a directory loses its client and keeps its other commands, in its place", { skip }, async t => {
  const f = await fixture(t);
  const first = await f.command("first", "early");
  const shared = await f.command("shared", "codex");
  await f.command("shared", "tool");
  const last = await f.command("last", "tool", "printf shadowed");
  const missing = path.join(f.root, "missing");

  const entries = clientFreePath(join(first, shared, missing, last, shared),
    { links: f.links }).split(path.delimiter);

  assert.deepEqual(entries, [first, entries[1], missing, last, entries[1]]);
  assert.ok(entries[1].startsWith(f.links + path.sep));
  assert.deepEqual(await readdir(entries[1]), ["tool"]);
  const env = { PATH: entries.join(path.delimiter) };
  assert.equal((await run("tool", [], { env })).stdout, "tool", "an earlier directory still wins");
  await assert.rejects(run("codex", [], { env }), { code: "ENOENT" });
  assert.deepEqual((await readdir(shared)).sort(), ["codex", "tool"], "the real directory is unchanged");
});

test("a PATH without a client stays as it is, and nothing is created for it", { skip }, async t => {
  const f = await fixture(t);
  const searchPath = join(await f.command("one", "node"), await f.command("two", "git"));
  assert.equal(clientFreePath(searchPath, { links: f.links }), searchPath);
  assert.equal((await readdir(f.root)).includes("links"), false);
});

test("a process started in a client's directory does not find it through PATH", { skip }, async t => {
  const f = await fixture(t);
  const cwd = await f.command("elsewhere", "codex");
  await f.command("elsewhere/bin", "codex");
  const tools = await f.command("tools", "tool");
  const searchPath = join("", tools, ".", "bin", "./bin", "");
  const start = (command, PATH) => run("/bin/sh", ["-c", command], { cwd, env: { PATH } });
  assert.equal((await start("codex", searchPath)).stdout, "codex", "the client is within reach");

  const filtered = clientFreePath(searchPath, { links: f.links });

  assert.equal(filtered, tools);
  assert.equal((await start("tool", filtered)).stdout, "tool");
  await assert.rejects(start("codex", filtered), { code: 127 });
});

// The system follows the link and then goes up; path.join would go up first.
test("a client behind a link followed by .. is found and left out", { skip }, async t => {
  const f = await fixture(t);
  await mkdir(path.join(f.root, "real/sub"), { recursive: true });
  await f.command("real/bin", "codex");
  await f.command("real/bin", "tool", 'printf "%s|" tool "$@"');
  await symlink(path.join(f.root, "real/sub"), path.join(f.root, "current"));
  const entry = `${f.root}/current/../bin`;
  const start = (command, PATH) => run(command, ["x"], { env: { PATH } });
  assert.equal((await start("codex", entry)).stdout, "codex", "the client is within reach");

  const filtered = clientFreePath(entry, { links: f.links });

  assert.equal((await start("tool", filtered)).stdout, "tool|x|");
  await assert.rejects(start("codex", filtered), { code: "ENOENT" });
});

// Such a directory cannot be copied, and what it holds can still be started.
test("a client in a directory that cannot be listed is reported, not passed over", {
  skip: skip || process.getuid() === 0 && "root lists every directory",
}, async t => {
  const f = await fixture(t);
  const hidden = await f.command("hidden", "codex");
  await chmod(hidden, 0o111);
  try {
    assert.throws(() => clientFreePath(hidden, { links: f.links }), { code: "EACCES" });
  } finally { await chmod(hidden, 0o755); }
});

test("a shell tool still loads files relative to its directory, and gets its arguments", { skip }, async t => {
  const f = await fixture(t);
  const bin = await f.command("it's a $(dir) with \"quotes\"/bin", "codex");
  await mkdir(path.join(bin, "../lib"));
  await writeFile(path.join(bin, "part.sh"), "beside=beside\n");
  await writeFile(path.join(bin, "../lib/part.sh"), "above=above\n");
  await writeFile(path.join(f.root, "top.sh"), "top=top\n");
  await writeFile(path.join(bin, "tool"),
    '#!/bin/sh\n. "$(dirname "$0")/part.sh"\n. "$(dirname "$0")/../lib/part.sh"\n. "$(dirname "$0")/../../top.sh"\nprintf "%s|" "$beside" "$above" "$top" "$(basename "$0")" "$@"\nexit 3\n', { mode: 0o755 });

  const filtered = clientFreePath(bin, { links: f.links });

  const failed = await run("tool", ["two words", "", "$HOME '*'"],
    { env: { PATH: join(filtered, "/usr/bin", "/bin") } }).catch(error => error);
  assert.equal(failed.stdout, "beside|above|top|tool|two words||$HOME '*'|");
  assert.equal(failed.code, 3);
  // The same through a link to the directory: the system goes up from where it leads.
  await symlink(bin, path.join(f.root, "linked"));
  const linked = clientFreePath(path.join(f.root, "linked"), { links: f.links });
  assert.match((await run("tool", [], { env: { PATH: join(linked, "/usr/bin", "/bin") } })
    .catch(error => error)).stdout, /^beside\|above\|top\|/);
});

test("a link to a directory with a colon in its name adds nothing to PATH", { skip }, async t => {
  const f = await fixture(t);
  await f.command("one:two/bin", "codex");
  await f.command("one:two/lib", "helper");
  await f.command("one:two/bin", "tool", '"$(/usr/bin/dirname "$(/usr/bin/dirname "$0")")/lib/helper"');
  await symlink(path.join(f.root, "one:two"), path.join(f.root, "plain"));
  const filtered = clientFreePath(path.join(f.root, "plain/bin"), { links: f.links });
  assert.equal(filtered.includes(path.delimiter), false);
  assert.equal((await run("tool", [], { env: { PATH: filtered } })).stdout, "helper");
  await assert.rejects(run("codex", [], { env: { PATH: filtered } }), { code: "ENOENT" });
  // Its plain name in the replacement can be another directory's real one.
  await mkdir(path.join(f.root, "one_two"));
  assert.throws(() => clientFreePath(path.join(f.root, "plain/bin"), { links: f.links }), /one_two.* are one name/);
});

test("the root of the file system can be an entry too", { skip }, async t => {
  const f = await fixture(t);
  // Nobody puts a client there for a test, so one of its directories stands for it.
  const filtered = clientFreePath("/", { links: f.links, commands: ["usr"] });
  const left = await readdir(filtered);
  assert.equal(left.includes("usr"), false);
  assert.equal(await readlink(path.join(filtered, "bin")), "//bin");
});

test("every other entry is a link to the real one, so it acts as it did", { skip }, async t => {
  const f = await fixture(t);
  const bin = await f.command("bin", "codex");
  await writeFile(path.join(bin, "notes"), "#!/bin/sh\n", { mode: 0o644 });
  await symlink("/bin/ls", path.join(bin, "program"));
  await symlink("nowhere", path.join(bin, "broken"));
  await mkdir(path.join(bin, "directory"));
  await run("mkfifo", [path.join(bin, "pipe")]);

  const filtered = clientFreePath(bin, { links: f.links });

  const names = ["broken", "directory", "notes", "pipe", "program"];
  assert.deepEqual((await readdir(filtered)).sort(), names);
  for (const name of names) assert.equal(await readlink(path.join(filtered, name)), path.join(bin, name));
});

// npm's layout: bin/npm is a relative link to a script that loads its neighbours.
test("a command that is itself a relative link still finds its own files", { skip }, async t => {
  const f = await fixture(t);
  const odd = "a\nline\u2028process.exit(9)//";
  const bin = await f.command(`${odd}/bin`, "codex");
  await writeFile(path.join(bin, "package.json"), '{"type":"module"}');
  const lib = path.join(f.root, odd, "lib/node_modules/npm/bin");
  await mkdir(lib, { recursive: true });
  await writeFile(path.join(lib, "version.cjs"), "module.exports = '1.2.3';");
  // As npm's does, it loads what is beside its real path; some also ask who is main.
  await writeFile(path.join(lib, "npm-cli.js"), "#!/usr/bin/env node\n"
    + "if (require.main === module) process.stdout.write([require('./version.cjs'), ...process.argv.slice(2)].join('|'));\n",
  { mode: 0o755 });
  await symlink("../lib/node_modules/npm/bin/npm-cli.js", path.join(bin, "npm"));
  await symlink(process.execPath, path.join(bin, "node"));

  const searchPath = clientFreePath(bin, { links: f.links });

  assert.notEqual(searchPath, bin);
  const env = { PATH: join(searchPath, "/usr/bin", "/bin") };
  assert.equal((await run("npm", ["two words", ""], { env })).stdout, "1.2.3|two words|");
  // How ACC and the packaging tests start npm: this Node on the file PATH names.
  const script = await npmCli(env, { platform: "linux", execPath: path.join(f.root, "node") });
  assert.equal((await run(process.execPath, [script, "two words", ""], { env })).stdout, "1.2.3|two words|");
});

test("only PATH changes, and Windows and a run that asks for real clients keep theirs", { skip }, async t => {
  const f = await fixture(t);
  const env = { PATH: await f.command("bin", "claude"), KEEP: "1" };
  const { PATH, ...rest } = withoutClients(env, { links: f.links });
  assert.deepEqual(rest, { KEEP: "1" });
  assert.equal(PATH.split(path.delimiter).some(directory => holdsClient(directory)), false);
  assert.equal(withoutClients(env, { links: f.links, platform: "win32" }), env);
  const asked = { ...env, ACC_REAL_CLIENTS: "1" };
  assert.equal(withoutClients(asked, { links: f.links }), asked);
});

test("the test processes can always run this Node, from a directory with no client", { skip }, async t => {
  const f = await fixture(t);
  const own = await f.command("own", "codex");
  const execPath = path.join(own, "node");
  await symlink(process.execPath, execPath);
  const tools = await f.command("tools", "tool");
  for (const PATH of [tools, "", undefined]) {
    const env = withoutClients({ PATH }, { links: f.links, execPath });
    const last = env.PATH.split(path.delimiter).at(-1);
    assert.deepEqual(await readdir(last), ["node"]);
    assert.equal(await realpath(path.join(last, "node")), process.execPath);
    assert.equal((await run("/usr/bin/env", ["node", "-p", "1 + 1"], { env })).stdout, "2\n");
    // What a test that needs this Node on its PATH takes: any directory that runs
    // it and holds no client, which a system Node's own can be.
    const taken = nodeDirectory(env, { execPath });
    assert.ok(env.PATH.split(path.delimiter).includes(taken));
    assert.equal(holdsClient(taken), false);
    assert.equal(await realpath(path.join(taken, "node")), process.execPath);
  }
  // What exec searches when PATH is not set stays, without a client it may hold.
  assert.equal((await run("sh", ["-c", "printf found"], { env: withoutClients({}, { links: f.links }) })).stdout,
    "found");
});
