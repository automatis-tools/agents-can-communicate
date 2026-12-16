import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { Worker } from "node:worker_threads";

import { removeFixture } from "./helpers/fixture-cleanup.mjs";
import { SLOW_HOOK_CLOCK as preload } from "./helpers/slow-clock.mjs";

const run = promisify(execFile);

// On Windows a .cmd has its limit in a timer runExecutable keeps, not in what it
// hands to execFile. The route is the same here; only cmd.exe is stood in for.
test("the hook preload records a probe's limit on both routes, and runs without a log", async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-slow-hook-clock-")));
  t.after(() => removeFixture(root));
  const log = path.join(root, "probes.jsonl");
  const sdk = pathToFileURL(path.resolve(import.meta.dirname,
    "../packages/adapter-sdk/src/index.mjs")).href;
  const program = `
    import { runExecutable } from ${JSON.stringify(sdk)};
    const node = process.execPath;
    const asWindows = { platform: "win32", env: { ComSpec: node }, killTree() {} };
    await runExecutable("claude.cmd", ["--version"], { timeout: 700 }, asWindows).catch(() => {});
    await runExecutable("claude.cmd", ["--unlimited"], {}, asWindows).catch(() => {});
    setTimeout(() => {}, 1);
    await runExecutable(node, ["--version"], { timeout: 900 });
    process.stdout.write("done");
  `;
  const invoke = async env => (await run(process.execPath,
    ["--import", preload, "--input-type=module", "-e", program],
    { env: { ...process.env, ACC_TEST_CLOCK_TIMES: "40", ...env } })).stdout;

  assert.equal(await invoke({ ACC_TEST_PROBE_LOG: log }), "done");
  const probes = (await readFile(log, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(probes.map(({ command, timeout }) => [command, timeout]),
    [700, null, 900].map(timeout => [path.basename(process.execPath), timeout]));
  assert.match(probes[0].args.join(" "), /claude\.cmd/);
  const { ACC_TEST_PROBE_LOG: _none, ...unlogged } = process.env;
  assert.equal((await run(process.execPath, ["--import", preload, "--input-type=module", "-e", program],
    { env: { ...unlogged, ACC_TEST_CLOCK_TIMES: "40" } })).stdout, "done");
});

// The hook fails open, so a preload that did nothing would look like a fast hook.
test("the hook preload refuses settings that would do nothing", async () => {
  for (const env of [{ ACC_TEST_EXPIRE_MS: "5000" }, { ACC_TEST_HELD_PROBE: "git" },
    { ACC_TEST_PROBE_READY: "/nowhere" }, { ACC_TEST_CLOCK_TIMES: "fast" }]) {
    await assert.rejects(run(process.execPath, ["--import", preload, "-e", ""],
      { env: { ...process.env, ...env } }), /ACC_TEST_HELD_PROBE needs|times is NaN/);
  }
});

// The log keeps what the hook asked for: a test of a cap reads it there.
test("the limit of a probe runs on the hook's clock, and that of a held probe on the real one", async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-slow-hook-clock-")));
  t.after(() => removeFixture(root));
  const log = path.join(root, "probes.jsonl"), ready = path.join(root, "ready");
  await writeFile(ready, "123\n");
  const standIn = path.join(root, "stand-in.mjs");
  await writeFile(standIn, `
    import childProcess from "node:child_process";
    import { promisify } from "node:util";
    globalThis.given = [];
    const start = (file, args, options) => { given.push(options?.timeout ?? null); return { pid: 123 }; };
    childProcess.execFile = start;
    start[promisify.custom] = (...args) => Object.assign(Promise.resolve(), { child: start(...args) });
  `);
  const { stdout } = await run(process.execPath, ["--import", pathToFileURL(standIn).href, "--import", preload,
    "--input-type=module", "-e", `
      import { execFile } from "node:child_process";
      import { promisify } from "node:util";
      execFile("/bin/claude", [], { timeout: 1000 });
      await promisify(execFile)("/bin/claude", [], { timeout: 900 });
      execFile("/bin/claude", [], {});
      execFile("/bin/ps", [], { timeout: 1000 });
      console.log(JSON.stringify(given));
    `], { env: { ...process.env, ACC_TEST_CLOCK_TIMES: "24", ACC_TEST_PROBE_LOG: log,
    ACC_TEST_HELD_PROBE: "ps", ACC_TEST_PROBE_READY: ready } });
  assert.deepEqual(JSON.parse(stdout), [24_000, 21_600, null, 1_000]);
  assert.deepEqual((await readFile(log, "utf8")).trim().split("\n").map(line => JSON.parse(line).timeout),
    [1_000, 900, null, 1_000]);
});

test("a worker thread of a hook goes on from the hook's time, or does not start", async () => {
  const { stdout } = await run(process.execPath, ["--import", preload, "--input-type=module", "-e", `
    import { once } from "node:events";
    import { Worker } from "node:worker_threads";
    import { clock } from ${JSON.stringify(preload)};
    await clock.advance(600_000);
    const from = Date.now();
    const worker = new Worker("import { parentPort } from 'node:worker_threads';"
      + "parentPort.postMessage(Date.now());", { eval: true });
    const [at] = await once(worker, "message");
    console.log(JSON.stringify([from, at, Date.now()]));
  `]);
  const [from, at, to] = JSON.parse(stdout);
  assert.ok(from <= at && at <= to, `the worker's clock was at ${at}, the hook's at ${from} to ${to}`);
  // A thread on the real clock started this one: there is no time to go on from.
  const worker = new Worker(new URL("data:text/javascript,"), { execArgv: ["--import", preload] });
  const error = await Promise.race([once(worker, "error").then(([reason]) => reason),
    once(worker, "exit").then(() => null)]);
  assert.match(String(error), /startAt is undefined/);
});
