import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { createClaudeCodeAdapter } from "@agents-can-communicate/adapter-claude-code";
import { recordInstall } from "@agents-can-communicate/installer";
import { runHook } from "../src/runner.mjs";
import { posixTransportTest as test } from "../../../tests/helpers/platform-scope.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";
import { serviceAfterHook } from "../../../tests/helpers/hook-service.mjs";
import { AHEAD_MS, SLOW_HOOK_CLOCK, slowClock } from "../../../tests/helpers/slow-clock.mjs";

const exec = promisify(execFile);
// A hook process ends by itself, whatever its optional diagnostics do. This ends only
// one that does not, long after any machine has run a hook on the slow clock.
const HOOK_PROCESS_MS = 120_000;
// How long a hook waits for its diagnostic at most.
const DIAGNOSTIC_MS = 1_500;
// What a native handshake is given before the hook goes on without it.
const HANDSHAKE_MS = 750;
const binary = path.resolve(import.meta.dirname, "../../../bin/acc.mjs");
const claudeCodeAdapter = createClaudeCodeAdapter();

async function machine(t) {
  // The in-process hooks' handshake (750 ms) and diagnostic (1.5 s) limits are no
  // subject here, or are moved past on purpose. A worker writes the diagnostic and
  // holds it to its own, real clock, so this clock also runs ahead of that one.
  const clock = slowClock(t, { aheadMs: AHEAD_MS });
  const home = await realpath(await mkdtemp(path.join(tmpdir(), "acc-attempt-")));
  const project = path.join(home, "project");
  const dataHome = path.join(home, "data");
  await mkdir(project);
  t.after(() => removeFixture(home));
  const env = { HOME: home, ACC_DATA_HOME: dataHome, ACC_NO_UPDATE_CHECK: "1", PATH: "",
    GIT_DIR: "", GIT_WORK_TREE: "" };
  const doctor = async (json = true) => {
    const { stdout } = await exec(process.execPath,
      [binary, "doctor", "--cwd", project, ...(json ? ["--json"] : [])], { env });
    return json ? JSON.parse(stdout).data.adapters.find(a => a.adapterId === "claude_code")
      .nativeDelivery.sessions : stdout;
  };
  // Consent is the install record, as `acc install --delivery` writes it; null
  // leaves whatever an earlier call recorded.
  const hook = async (name, { kind = "SessionStart", policy = "actionable", pid = true,
    bindNativeSession, policySource } = {}) => {
    if (policy !== null) {
      await recordInstall({ dataHome, adapterId: claudeCodeAdapter.id, version: "2.1.282",
        artifacts: [], deliveryPolicy: policy });
    }
    const adapter = { ...claudeCodeAdapter,
      nativeDelivery: { ...claudeCodeAdapter.nativeDelivery,
        ...(policySource ? { policySource } : {}) },
      ...(bindNativeSession ? { bindNativeSession } : {}) };
    // No case here is about this in-process hook's budget, so a loaded machine
    // must not spend it and turn the hook's work into a fail-open answer.
    const result = await runHook({ includeSessions: true, adapterId: adapter.id, adapters: { [adapter.id]: adapter },
      payload: { hook_event_name: kind, session_id: name, cwd: project,
        prompt: "secret-prompt-must-not-be-recorded" }, dataHome, env,
      readProcessTable: async () => pid
        ? new Map([[process.pid, { ppid: 1, comm: "claude" }]]) : new Map(),
      probeClientVersion: async () => "2.1.282", platform: "darwin-arm64", budgetMs: 60_000 });
    assert.equal(result.failed, undefined, result.reason);
    assert.equal(result.timedOut, undefined);
    return result;
  };
  const bindingFile = async name => {
    const entries = await readdir(dataHome, { recursive: true });
    for (const entry of entries.filter(file => file.endsWith(".json") && file.includes("bindings"))) {
      const file = path.join(dataHome, entry);
      const record = JSON.parse(await readFile(file, "utf8"));
      if (record.harnessSessionId === name) return { file, record };
    }
    throw new Error(`missing hook owner ${name}`);
  };
  const attemptFile = async name => {
    const { file, record: owner } = await bindingFile(name);
    const target = path.join(path.dirname(path.dirname(file)), "native-attempts", path.basename(file));
    return { file: target, record: JSON.parse(await readFile(target, "utf8")), owner };
  };
  return { clock, home, dataHome, doctor, hook, bindingFile, attemptFile };
}

test("doctor preserves the hook's missing consent and PID failures per session", async t => {
  const m = await machine(t);
  const missing = await m.hook("missing", { policy: null });
  const unknown = await m.hook("unknown", { pid: false });
  const sessions = await m.doctor();
  assert.ok(Array.isArray(sessions), "doctor discarded the hook's native binding outcomes");
  assert.equal(JSON.stringify(sessions).includes(unknown.generation), false,
    "doctor leaked the session mutation credential");
  const a = sessions.find(s => s.sessionId === missing.accSessionId);
  const b = sessions.find(s => s.sessionId === unknown.accSessionId);
  assert.equal(a.lastAttempt.policyStatus, "missing");
  assert.equal(a.lastAttempt.state, "off");
  assert.equal(b.lastAttempt.reasonCode, "client_process_unknown");
  assert.equal(b.lastAttempt.policy, "actionable");
  assert.equal(b.lastAttempt.clientProcess, "unknown");
  assert.match(await m.doctor(false), /client process could not be identified/);
  assert.match(await m.doctor(false), /delivery policy was absent/);
  assert.doesNotMatch(JSON.stringify(sessions), /secret-prompt/);
});

test("a later turn replaces the failed attempt; old success never claims current delivery", async t => {
  const m = await machine(t);
  const failed = await m.hook("retry", { bindNativeSession: async () => {
    throw new Error("secret-endpoint-and-vendor-error");
  } });
  let [session] = await m.doctor();
  assert.equal(session?.lastAttempt?.reasonCode, "handshake_failed");
  const active = await m.hook("retry", { kind: "UserPromptSubmit", bindNativeSession: async () => ({
    supported: true, clientVersion: "2.1.282", protocolContract: "claude-code-inbox-socket-v1",
    modes: ["livePush"], opaqueEndpointRef: "secret-endpoint-and-vendor-error",
    leaseUntil: new Date(Date.now() + 60_000).toISOString(), reasonCode: null }) });
  [session] = await m.doctor();
  assert.equal(session.lastAttempt.state, "active");
  assert.equal(session.sessionId, failed.accSessionId);
  // Doctor verifies a leased binding through the adapter's refresh. This
  // fixture's opaque reference has no inbox endpoint behind it, so the live
  // check reports it undeliverable - the attempt itself stays the active one.
  assert.equal(session.runtime, "degraded");
  assert.equal(session.delivery.deliverable, false);
  const service = await serviceAfterHook(active);
  await service.clearDeliveryBinding({ sessionId: failed.accSessionId,
    generation: active.generation ?? failed.generation });
  [session] = await m.doctor();
  assert.equal(session.lastAttempt.state, "active");
  assert.equal(session.runtime, "unbound");
  const { record } = await m.attemptFile("retry");
  assert.equal(record.attempt.state, "active");
  assert.equal(Array.isArray(record.attempt), false);
  assert.doesNotMatch(JSON.stringify(record), /secret-/);
});

test("doctor ignores superseded or corrupt attempts and closed sessions", async t => {
  const m = await machine(t);
  const started = await m.hook("restart", { pid: false });
  const { file, record } = await m.attemptFile("restart");
  assert.equal(record.attempt?.reasonCode, "client_process_unknown");
  await writeFile(file, JSON.stringify({ ...record, generation: "generation_obsolete" }));
  assert.equal((await m.doctor())[0].lastAttempt, null);
  await writeFile(file, JSON.stringify({ ...record,
    attempt: { ...record.attempt, reasonCode: "secret-vendor-output" } }));
  assert.equal((await m.doctor())[0].lastAttempt, null);
  await writeFile(file, JSON.stringify({ ...record, attempt: {
    ...record.attempt, prompt: "secret-extra-property" } }));
  assert.doesNotMatch(JSON.stringify(await m.doctor()), /secret-extra-property/);
  await writeFile(file, JSON.stringify(record));
  const service = await serviceAfterHook(started);
  await service.closeSession({ sessionId: started.accSessionId, generation: started.generation });
  assert.deepEqual(await m.doctor(), []);
  const fresh = await m.hook("restart", { policy: "off" });
  const [session] = await m.doctor();
  assert.notEqual(session.sessionId, started.accSessionId);
  assert.equal(session.sessionId, fresh.sessions[0].sessionId);
  assert.equal(session.lastAttempt.policyStatus, "off");
  assert.equal(session.lastAttempt.reasonCode, null);
});

test("handshake timeout and recorded consent survive into doctor without vendor output", async t => {
  const m = await machine(t);
  await recordInstall({ dataHome: m.dataHome, adapterId: "claude_code", version: "2.1.282",
    artifacts: [], deliveryPolicy: "all" });
  let passed;
  await m.hook("timeout", { policySource: "installation-record", policy: null,
    bindNativeSession: () => {
      setImmediate(() => { passed = m.clock.advance(HANDSHAKE_MS); });
      return new Promise(() => {});
    } });
  await passed;
  const [session] = await m.doctor();
  assert.equal(session?.lastAttempt?.reasonCode, "handshake_timeout");
  assert.equal(session.lastAttempt.policy, "all");
  assert.equal(session.lastAttempt.policySource, "installation-record");
});


test("diagnostic write failure cannot discard an otherwise successful hook", async t => {
  const m = await machine(t);
  await m.hook("write-failure", { bindNativeSession: async () => {
    const { file } = await m.bindingFile("write-failure");
    await writeFile(path.join(path.dirname(path.dirname(file)), "native-attempts"), "blocked");
    throw new Error("private-handshake-failure");
  } });
  const [session] = await m.doctor();
  assert.equal(session.lastAttempt, null);
  assert.equal(session.runtime, "unbound");
  assert.match(await m.doctor(false), /no native binding attempt observed/);
  assert.doesNotMatch(await m.doctor(false), /private-handshake-failure/);
});

// A hook process whose diagnostic write takes `takesMs` of its clock, in the hook and
// in the worker that writes, or never ends once that has passed. Real time is no part
// of either.
async function diagnosticPreload(m, { takesMs, ends = true }) {
  const preload = path.join(m.home, "diagnostic.mjs");
  await writeFile(preload, `
    import fs from "node:fs/promises";
    import { syncBuiltinESMExports } from "node:module";
    import { BroadcastChannel, isMainThread } from "node:worker_threads";
    import { clock } from ${JSON.stringify(SLOW_HOOK_CLOCK)};
    const channel = new BroadcastChannel("diagnostic");
    const write = fs.writeFile;
    if (isMainThread) {
      channel.onmessage = async () => {
        await clock.advance(${takesMs});
        channel.postMessage("the hook's clock has moved");
      };
      channel.unref();
    } else fs.writeFile = async (file, ...args) => {
      if (String(file).includes("native-attempts")) {
        const moved = new Promise(resolve => { channel.onmessage = resolve; });
        channel.postMessage("writing");
        await moved;
        await clock.advance(${takesMs});
        ${ends ? "channel.close();" : "await new Promise(() => {});"}
      }
      return write(file, ...args);
    };
    syncBuiltinESMExports();
  `);
  return preload;
}

test("a diagnostic write past a quarter second is still recorded", async t => {
  const m = await machine(t);
  await recordInstall({ dataHome: m.dataHome, adapterId: "claude_code", version: "2.1.282",
    artifacts: [], deliveryPolicy: "off" });
  const preload = await diagnosticPreload(m, { takesMs: 400 });
  const child = exec(process.execPath, ["--import", preload,
    path.resolve(import.meta.dirname, "../../../bin/acc-hook.mjs"), "claude_code"], {
    cwd: path.join(m.home, "project"), timeout: HOOK_PROCESS_MS,
    env: { HOME: m.home, ACC_DATA_HOME: m.dataHome, ACC_NO_UPDATE_CHECK: "1", PATH: "",
      GIT_DIR: "", GIT_WORK_TREE: "" },
  });
  child.child.stdin.end(JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "paced",
    cwd: path.join(m.home, "project"), prompt: "continue" }));
  const { stdout } = await child;
  assert.match(stdout, /ACC|acc/);
  const [session] = await m.doctor();
  assert.equal(session?.lastAttempt?.policyStatus, "off",
    "a write slower than the diagnostic budget was abandoned");
});

test("slow diagnostic I/O cannot hold the hook process open or replace its owner", async t => {
  const m = await machine(t);
  await m.hook("slow", { pid: false });
  const before = await m.bindingFile("slow");
  const preload = await diagnosticPreload(m, { takesMs: DIAGNOSTIC_MS, ends: false });
  const child = exec(process.execPath, ["--import", preload,
    path.resolve(import.meta.dirname, "../../../bin/acc-hook.mjs"), "claude_code"], {
    cwd: path.join(m.home, "project"), timeout: HOOK_PROCESS_MS,
    env: { HOME: m.home, ACC_DATA_HOME: m.dataHome, ACC_NO_UPDATE_CHECK: "1", PATH: "",
      GIT_DIR: "", GIT_WORK_TREE: "" },
  });
  child.child.stdin.end(JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "slow",
    cwd: path.join(m.home, "project"), prompt: "continue" }));
  const { stdout } = await child;
  assert.match(stdout, /ACC|acc/);
  assert.deepEqual((await m.bindingFile("slow")).record, before.record,
    "optional diagnostic I/O rewrote functional hook ownership");
  assert.equal((await m.doctor())[0].lastAttempt.reasonCode, "client_process_unknown",
    "an abandoned diagnostic was published after its deadline");
  const driver = path.join(m.home, "near-deadline.mjs");
  await writeFile(driver, `
    import { runHook } from ${JSON.stringify(new URL("../src/runner.mjs", import.meta.url).href)};
    import { createClaudeCodeAdapter } from ${JSON.stringify(new URL(
      "../../adapter-claude-code/src/adapter.mjs", import.meta.url).href)};
    import workers from "node:worker_threads";
    import { syncBuiltinESMExports } from "node:module";
    const Worker = workers.Worker;
    let diagnosticWorkers = 0;
    workers.Worker = class extends Worker {
      constructor(...args) { diagnosticWorkers += 1; super(...args); }
    };
    syncBuiltinESMExports();
    // Freeze logical budget time after normalization. CI scheduling must not
    // turn ordinary hook work into a false accusation against optional I/O.
    let budgetNow = Date.now();
    Date.now = () => budgetNow;
    const original = createClaudeCodeAdapter();
    const adapter = { ...original, normalizeHook: payload => {
      budgetNow += 4251; // 749ms remain: below the diagnostic allocation threshold.
      return original.normalizeHook(payload);
    } };
    const result = await runHook({ includeSessions: true, adapterId: adapter.id, adapters: { [adapter.id]: adapter },
      budgetMs: 5000, dataHome: process.env.ACC_DATA_HOME, env: process.env,
      payload: { hook_event_name: "UserPromptSubmit", session_id: "slow", cwd: process.cwd() } });
    process.stdout.write(JSON.stringify({ timedOut: result.timedOut, failed: result.failed,
      diagnosticWorkers, stdout: result.stdout }));
  `);
  const nearDeadline = JSON.parse((await exec(process.execPath, ["--import", preload, driver], {
    cwd: path.join(m.home, "project"), timeout: HOOK_PROCESS_MS,
    env: { HOME: m.home, ACC_DATA_HOME: m.dataHome, ACC_NO_UPDATE_CHECK: "1", PATH: "",
      GIT_DIR: "", GIT_WORK_TREE: "" },
  })).stdout);
  assert.equal(nearDeadline.diagnosticWorkers, 0,
    "optional diagnostic work was started without its reserved budget");
  assert.equal(nearDeadline.timedOut, undefined,
    "optional diagnostics consumed the remaining functional hook budget");
  assert.equal(nearDeadline.failed, undefined);
  assert.match(nearDeadline.stdout, /ACC|acc/);
  await m.hook("slow", { policy: "off" });
  assert.equal((await m.doctor())[0].lastAttempt.policyStatus, "off",
    "a dead diagnostic writer prevented a subsequent session from recording its result");
});
