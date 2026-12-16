import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { createPackedAcc } from "../helpers/packed-acc.mjs";

// The installed program, on a hook clock that runs slower than the machine's
// (see slow-hook-clock.mjs). The probe here never ends by itself, so a hook that
// ends had it ended. A probe whose cap does not work holds the hook until its
// budget, two minutes on this clock, runs out: the hook then fails open, and no
// session is attached. Neither answer depends on how fast the machine is.
const CLOCK_TIMES = 24;
const HOOK_BUDGET_MS = 5_000;
const PROBE_CAP_MS = 1_000;
// Ends only a hook that its own budget did not end.
const WATCHDOG_MS = 2 * HOOK_BUDGET_MS * CLOCK_TIMES;
const onSlowClock = (packed, probeLog) => ({
  args: ["--import", pathToFileURL(path.resolve(import.meta.dirname,
    "../helpers/slow-hook-clock.mjs")).href, packed.hookBin, "claude_code"],
  env: { ACC_TEST_CLOCK_TIMES: String(CLOCK_TIMES), ACC_TEST_PROBE_LOG: probeLog },
});
const recordsOf = async file => (await readFile(file, "utf8").catch(error => {
  if (error.code === "ENOENT") return "";
  throw error;
})).split("\n").filter(Boolean);
const probesIn = async probeLog => (await recordsOf(probeLog)).map(line => JSON.parse(line));

for (const command of ["git", "claude", "ps"]) {
test(`the installed hook bounds its ${command} probe when it ignores SIGTERM`, {
  skip: process.platform === "win32" ? "the owned probe fixture uses a POSIX shell and /bin/sleep" : false,
}, async t => {
  const packed = await createPackedAcc(t);
  const shim = path.join(packed.clientBin, command);
  const pidFile = path.join(packed.root, "owned-probe-pids");
  // Ready means SIGTERM is already ignored. The hook process is held until then,
  // so no cap reaches a shell that SIGTERM would still end.
  const readyFile = path.join(packed.root, "ready-probe-pids");
  await writeFile(shim, `#!/bin/sh
printf '%s\\n' "$$" >> "$ACC_FIXTURE_PROBE_PID"
trap '' TERM
printf '%s\\n' "$$" >> "$ACC_TEST_PROBE_READY"
exec /bin/sleep 3600
`);
  await chmod(shim, 0o755);
  const sessionId = `slow-${command}-native`;
  const participantId = `slow-${command}-writer`;
  const probeLog = path.join(packed.root, "probes.jsonl");
  const hook = onSlowClock(packed, probeLog);
  const child = spawn(process.execPath, hook.args, {
    cwd: packed.project,
    env: { ...packed.env, ...hook.env, ACC_FIXTURE_PROBE_PID: pidFile, ACC_PARTICIPANT: participantId,
      ACC_TEST_HELD_PROBE: command, ACC_TEST_PROBE_READY: readyFile,
      // Git has no cap of its own: what bounds it is the hook's whole budget,
      // which passes here while Git runs.
      ...(command === "git" ? { ACC_TEST_EXPIRE_MS: String(HOOK_BUDGET_MS) } : {}) },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "", stderr = "", watchdogFired = false;
  child.stdout.on("data", chunk => { stdout += chunk; });
  child.stderr.on("data", chunk => { stderr += chunk; });
  const exited = once(child, "exit");
  const watchdog = setTimeout(() => {
    watchdogFired = true;
    child.kill("SIGKILL");
  }, WATCHDOG_MS);
  let result;
  try {
    child.stdin.end(JSON.stringify({ hook_event_name: "SessionStart", session_id: sessionId,
      cwd: packed.project, source: "startup" }));
    result = await exited;
  } finally {
    clearTimeout(watchdog);
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exited;
    // The shim execs sleep in the recorded PID. Only fixture-owned processes
    // are killed; an aborted probe may already have exited normally.
    const probePids = [...new Set((await recordsOf(pidFile)).map(Number))];
    for (const pid of probePids) {
      assert.ok(Number.isInteger(pid) && pid > 0, "fixture recorded an invalid probe PID");
      try { process.kill(pid, "SIGKILL"); } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
    await rm(shim, { force: true });
  }
  const probes = (await probesIn(probeLog)).filter(probe => probe.command === command);
  const limits = probes.map(probe => probe.timeout);
  assert.ok(probes.length > 0, `the stalled ${command} probe never ran`);
  const ready = await recordsOf(readyFile);
  assert.deepEqual(probes.filter(probe => !ready.includes(String(probe.pid))), [],
    `a ${command} probe was not yet ignoring SIGTERM`);
  assert.equal(watchdogFired, false, "the hook waited for a probe nothing ended");
  assert.deepEqual(result, [0, null]);
  assert.ok(Buffer.byteLength(stderr) <= 512);
  const binding = await packed.findBinding(sessionId);
  const roster = (await packed.acc(["status"])).participants;
  if (command === "git") {
    assert.equal(stdout, "");
    assert.ok(limits.every(limit => limit > 0 && limit <= HOOK_BUDGET_MS),
      `Git was given longer than the hook's budget: ${limits}`);
    assert.match(stderr, /coordination.*unavailable/i);
    assert.equal(binding, null);
    assert.deepEqual(roster, []);
  } else {
    assert.ok(limits.every(limit => limit > 0 && limit <= PROBE_CAP_MS),
      `the probe was given longer than its cap: ${limits}`);
    assert.ok(binding, "an optional probe timeout prevented advisory participation");
    assert.notEqual(stdout, "", "optional probe timeout must retain restored owner context");
    const context = JSON.parse(stdout).hookSpecificOutput;
    assert.equal(context.hookEventName, "SessionStart");
    assert.match(context.additionalContext,
      new RegExp(`^ACC CLI \\(append\\): --session ${binding.accSessionId} --generation ${binding.generation} --cwd `));
    assert.equal(binding.clientVersion, undefined);
    assert.equal(binding.clientPid, undefined);
    assert.equal(roster.length, 1);
    assert.equal(roster[0].participantId, participantId);
    assert.equal(roster[0].sessionId, binding.accSessionId);
    assert.equal(roster[0].presence, "online");
    const snapshot = (await packed.acc(["sync", "--scope", "full"])).snapshot;
    assert.equal(snapshot.sessions.length, 1);
    assert.equal(snapshot.sessions[0].pid, null);
    // The probe timed out, so the binding records no version - and the session
    // is still this client, running the guard hooks the installer wrote. The
    // capabilities its captures prove therefore stand, enforcement included.
    assert.equal(snapshot.sessions[0].enforcement, "guarded");
    await packed.acc(["heartbeat", "--session", binding.accSessionId,
      "--generation", binding.generation]);
  }
});
}

// The Windows side of the same bound. npm installs a client as a `.cmd`, which
// cmd.exe runs by starting node as a child of its own; a version probe that hangs
// there outlived its limit while execFile waited for that child's pipes.
test("windows: the installed hook bounds a hung claude.cmd version probe",
  { skip: process.platform !== "win32" && "npm installs a client as a .cmd only on Windows" },
  async t => {
    const { writeFakeClient } = await import("../helpers/fake-client.mjs");
    const packed = await createPackedAcc(t);
    const pidFile = path.join(packed.root, "owned-probe-pids");
    await writeFakeClient(packed.clientBin, "claude", { script:
      `import { appendFileSync } from "node:fs";\n`
      + `appendFileSync(${JSON.stringify(pidFile)}, process.pid + "\\n");\n`
      + "setInterval(() => {}, 60000);\n" });
    const sessionId = "hung-claude-cmd";
    const probeLog = path.join(packed.root, "probes.jsonl");
    const hook = onSlowClock(packed, probeLog);
    const child = spawn(process.execPath, hook.args, {
      cwd: packed.project, env: { ...packed.env, ...hook.env, ACC_PARTICIPANT: "hung-cmd-writer" },
      stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
    });
    let stdout = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.resume();
    const exited = once(child, "exit");
    let watchdogFired = false;
    const watchdog = setTimeout(() => { watchdogFired = true; child.kill(); }, WATCHDOG_MS);
    child.stdin.end(JSON.stringify({ hook_event_name: "SessionStart", session_id: sessionId,
      cwd: packed.project, source: "startup" }));
    const result = await exited;
    clearTimeout(watchdog);

    const pids = (await readFile(pidFile, "utf8").catch(() => "")).trim().split(/\s+/)
      .filter(Boolean).map(Number);
    const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
    for (const deadline = Date.now() + 60_000; pids.some(alive) && Date.now() < deadline;) {
      await new Promise(resolve => { setTimeout(resolve, 100); });
    }
    const survivors = pids.filter(alive);
    for (const pid of survivors) process.kill(pid);

    assert.ok(pids.length > 0, "the hung claude.cmd probe never ran");
    assert.deepEqual(survivors, [], "the node claude.cmd started outlived the hook");
    assert.equal(watchdogFired, false, "the hook waited for a probe nothing ended");
    // cmd.exe runs the shim, so the client is named on its command line.
    const limits = (await probesIn(probeLog))
      .filter(probe => /claude\.cmd/i.test(probe.args.join(" "))).map(probe => probe.timeout);
    assert.ok(limits.length > 0, "the hook never started claude.cmd");
    assert.ok(limits.every(limit => limit > 0 && limit <= PROBE_CAP_MS),
      `the probe was given longer than its cap: ${limits}`);
    assert.deepEqual(result, [0, null]);
    const binding = await packed.findBinding(sessionId);
    assert.ok(binding, "a hung optional probe prevented the session from attaching");
    assert.equal(binding.clientVersion, undefined);
    assert.notEqual(stdout, "", "the attached session's owner context is missing");
  });
