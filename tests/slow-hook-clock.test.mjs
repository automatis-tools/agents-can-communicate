import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { removeFixture } from "./helpers/fixture-cleanup.mjs";

const run = promisify(execFile);

// On Windows a .cmd has its limit in a timer runExecutable keeps, not in what it
// hands to execFile. The route is the same here; only cmd.exe is stood in for.
test("the hook preload records a probe's limit on both routes, and runs without a log", async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-slow-hook-clock-")));
  t.after(() => removeFixture(root));
  const log = path.join(root, "probes.jsonl");
  const preload = new URL("./helpers/slow-hook-clock.mjs", import.meta.url).href;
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
  const preload = new URL("./helpers/slow-hook-clock.mjs", import.meta.url).href;
  for (const env of [{ ACC_TEST_EXPIRE_MS: "5000" }, { ACC_TEST_HELD_PROBE: "git" },
    { ACC_TEST_PROBE_READY: "/nowhere" }, { ACC_TEST_CLOCK_TIMES: "fast" }]) {
    await assert.rejects(run(process.execPath, ["--import", preload, "-e", ""],
      { env: { ...process.env, ...env } }), /ACC_TEST_HELD_PROBE needs|times is NaN/);
  }
});
