import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

const entry = new URL("../src/managed-runtime/entry.mjs", import.meta.url).href;
async function fixture(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-entry-")));
  t.after(() => removeFixture(root));
  const managerRoot = path.join(root, "acc", "runtime");
  const runtime = { version: "0.4.0", root: path.join(managerRoot, "generations", "0.4.0-test") };
  await mkdir(path.join(runtime.root, "bin", "entrypoints"), { recursive: true });
  const marker = path.join(root, "imported");
  for (const kind of ["acc", "acc-hook", "acc-mcp", "acc-antigravity-relay"]) {
    await writeFile(path.join(runtime.root, "bin", "entrypoints", `${kind}.mjs`),
      `import {writeFile,readFile,readdir} from 'node:fs/promises';
`
      + `const dir = ${JSON.stringify(path.join(managerRoot, 'leases'))};
`
      + `const leases = await Promise.all((await readdir(dir)).map(async n=>JSON.parse(await readFile(dir+'/'+n,'utf8'))));
`
      + `if(!leases.some(l=>l.pid===process.pid)) throw new Error('import before admission');
`
      + `await writeFile(${JSON.stringify(marker)},${JSON.stringify(kind)});\n`
      + "export async function main() { process.stdout.write('ready\\n'); process.stdin.resume(); }\n");
  }
  const control = { schemaVersion: 1, active: runtime, pending: null, phase: "ready", auto: false,
    pin: null, checkedAt: null, home: root, targets: [], notice: null };
  await writeFile(path.join(managerRoot, "control.json"), JSON.stringify(control));
  // This generation has reclaimed already, so an entry starts no background
  // worker. One would be detached from the entry with its working directory in
  // the runtime root, which Windows then refuses to remove until it exits.
  await writeFile(path.join(managerRoot, "reclaim.json"), JSON.stringify({ schemaVersion: 1,
    activeRoot: runtime.root }));
  return { root, managerRoot, runtime, marker, control };
}
function child(t, f, kind) {
  const code = `process.argv = [process.execPath, "fixture"];
import {runEntry} from ${JSON.stringify(entry)}; await runEntry(${JSON.stringify({
    kind, managerRoot: f.managerRoot, packageRoot: path.join(f.root, "missing-source") })});`;
  const cp = spawn(process.execPath, ["--input-type=module", "-e", code], {
    env: { ...process.env, ACC_NO_UPDATE_CHECK: "1" }, stdio: ["pipe", "pipe", "pipe"] });
  t.after(() => { if (cp.exitCode === null) cp.kill("SIGKILL"); });
  let stdout = "", stderr = "";
  cp.stdout.on("data", b => { stdout += b; }); cp.stderr.on("data", b => { stderr += b; });
  const done = once(cp, "exit");
  return { cp, done, output: () => ({ stdout, stderr }) };
}
// Resolves when the entry says so, and fails when it exits without: how long a
// loaded machine takes to start it is not a result.
async function ready(c) {
  const said = new Promise(resolve => {
    const look = () => { if (c.output().stdout.includes("ready")) resolve(true); };
    c.cp.stdout.on("data", look);
    look(); // It may have said so before this was called.
  });
  if (await Promise.race([said, c.done.then(() => false)])) return;
  assert.fail(`entry never ready: ${JSON.stringify(c.output())}`);
}

test("every entry point registers the actual process before importing the selected runtime", async t => {
  const f = await fixture(t);
  for (const kind of ["acc", "acc-hook", "acc-mcp", "acc-antigravity-relay"]) {
    const c = child(t, f, kind);
    await ready(c);
    assert.equal(await readFile(f.marker, "utf8"), kind);
    const leases = await Promise.all((await readdir(path.join(f.managerRoot, "leases")))
      .filter(n => n.endsWith(".json")).map(async n => JSON.parse(await readFile(path.join(f.managerRoot, "leases", n), "utf8"))));
    assert.equal(leases.some(l => l.pid === c.cp.pid && l.kind === kind && l.runtime.root === f.runtime.root), true);
    assert.equal(c.cp.exitCode, null, "main has returned but idle process is still protected");
    c.cp.stdin.end(); await c.done;
  }
});

test("activation blocks runtime import and hooks still exit successfully", async t => {
  const f = await fixture(t);
  await writeFile(path.join(f.managerRoot, "control.json"), JSON.stringify({ ...f.control,
    phase: "activating", pending: f.runtime }));
  const c = child(t, f, "acc-hook");
  const [code] = await c.done;
  assert.equal(code, 0);
  assert.equal(c.output().stdout, "");
  assert.match(c.output().stderr, /coordination unavailable|update/i);
  assert.equal((await readdir(f.root)).includes("imported"), false);
});

// `selected` is read (as control.active.root) before admission is attempted,
// and this fallback path never acquires a lease for it. If activation and a
// reclaim pass both complete while this recovery import is in flight, the
// generation it names can be gone: the read side must degrade gracefully
// instead of crashing with a raw stack.
test("a reclaimed generation degrades acc management-only recovery instead of crashing", async t => {
  const f = await fixture(t);
  await writeFile(path.join(f.managerRoot, "control.json"), JSON.stringify({ ...f.control,
    phase: "activating", pending: f.runtime }));
  await rm(f.runtime.root, { recursive: true, force: true });
  const c = child(t, f, "acc");
  const [code] = await c.done;
  assert.equal(code, 4);
  assert.match(c.output().stderr, /runtime unavailable/i);
});

test("a reclaimed generation degrades the relay to graceful unavailability instead of crashing", async t => {
  const f = await fixture(t);
  await writeFile(path.join(f.managerRoot, "control.json"), JSON.stringify({ ...f.control,
    phase: "activating", pending: f.runtime }));
  await rm(f.runtime.root, { recursive: true, force: true });
  const c = child(t, f, "acc-antigravity-relay");
  const [code] = await c.done;
  assert.equal(code, 0);
  assert.match(c.output().stderr, /coordination unavailable/i);
});
