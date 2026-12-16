import { spawn as nodeSpawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";

import { loadSessionBinding } from "@agents-can-communicate/adapter-sdk";

import { ENDPOINT_VARIABLES, endpointFrom } from "./agentapi.mjs";
import { askRelay, isPrintMode, isSocketSafe } from "./native-delivery.mjs";
import { listRegistrations, readRegistration } from "./relay-endpoint.mjs";
import { spawnRelayOutsideJob } from "./relay-start-win.mjs";
import { RELAY_MARK } from "./relays.mjs";

/**
 * The command the agent runs once per conversation.
 *
 * It is the only ACC code that sees the session endpoint in an environment it
 * did not create, and its job is to move that endpoint somewhere smaller: into
 * the memory of a detached child started without it. Every refusal is one line
 * and exit 0 - this runs inside the agent's own turn, where an error is
 * something the model has to reason about, not a crash.
 */
export const REFUSALS = Object.freeze({
  noEndpoint: "ACC: this shell has no Antigravity session endpoint; run this from an Antigravity agent.",
  notUnderAgy: "ACC: no Antigravity process was found above this command; nothing was started.",
  printMode: "ACC: this is a print-mode session, which ends with its turn; live delivery is not needed here.",
  policyOff: "ACC: live delivery is off for Antigravity; enable it with acc install --adapter antigravity --delivery actionable.",
  noSession: "ACC: this conversation has no ACC session yet; send it one prompt, then run this again.",
  alreadyRunning: "ACC: live delivery is already running for this conversation.",
  unverified: "ACC: a relay is registered for this conversation, but this shell may not connect to check it; "
    + "nothing was started. Run this again with approval to connect outside the sandbox.",
});
const FAILED = "ACC: live delivery did not start; peers still reach this conversation at its next turn.";

export function cleanEnv(env) {
  const next = { ...env };
  for (const name of ENDPOINT_VARIABLES) delete next[name];
  return next;
}

/**
 * The workspace whose ACC session this conversation opened - found by the
 * conversation id, in exactly one workspace, and owned by this very agy.
 */
export async function findConversation({ dataHome, conversationId, agyPid,
  load = loadSessionBinding, list = readdir }) {
  const workspaces = path.join(dataHome, "acc", "workspaces");
  let names;
  try { names = await list(workspaces); } catch { return null; }
  const found = [];
  for (const workspaceId of names) {
    const runtimeDir = path.join(workspaces, workspaceId);
    const binding = await load({ runtimeDir, harnessSessionId: conversationId }).catch(() => null);
    if (binding !== null && binding.clientPid === agyPid) found.push({ runtimeDir, workspaceId, binding });
  }
  return found.length === 1 ? found[0] : null;
}

const PROBE_MS = 1_000;
export const UNVERIFIED = "unverified";

/**
 * Whether the relay that wrote this registration still answers on its own
 * endpoint, or UNVERIFIED when this shell may not ask.
 */
async function answersRegistration(record, { runtimeDir }) {
  if (!await isSocketSafe(record.socketPath)) return false;
  try {
    const pong = await askRelay(record.socketPath, { nonce: record.nonce, ping: true }, PROBE_MS);
    return pong?.accepted === true && pong.ping === true;
  } catch (error) {
    // A sandbox around this shell refuses connect(2), which says nothing about
    // the relay. A running one keeps renewing its lease, so judge the lease as it
    // is now: the record in hand may be older than the last renewal.
    if (!["EPERM", "EACCES"].includes(error?.code)) return false;
    const current = await readRegistration({ runtimeDir, endpointId: record.endpointId });
    return current?.nonce === record.nonce && Date.parse(current.leaseUntil) > Date.now()
      ? UNVERIFIED : false;
  }
}

/**
 * Whether this conversation already has its relay.
 *
 * A live pid is not enough: pids are reused, also by another conversation's
 * relay, whose command line carries the same mark. The nonce and the endpoint
 * belong to one registration, so only its own relay answers the ping. A relay
 * this shell could not ask is UNVERIFIED: not reported as running, and no
 * second one is started beside it.
 */
export async function relayServesConversation({ runtimeDir, conversationId, alive, argvOf,
  probe = answersRegistration, list = listRegistrations }) {
  let unverified = false;
  for (const record of await list({ runtimeDir })) {
    if (record.conversationId !== conversationId || !alive(record.relayPid)) continue;
    const argv = await argvOf(record.relayPid).catch(() => []);
    if (!argv.some(arg => arg.includes(RELAY_MARK))) continue;
    const answer = await probe(record, { runtimeDir });
    if (answer === true) return true;
    unverified ||= answer === UNVERIFIED;
  }
  return unverified && UNVERIFIED;
}

export async function startRelay(ports) {
  try {
    const endpoint = endpointFrom(ports.env);
    if (endpoint === null) return REFUSALS.noEndpoint;
    const agyPid = ports.resolveAgyPid(await ports.readTable(), ports.pid);
    if (!Number.isInteger(agyPid) || agyPid <= 0) return REFUSALS.notUnderAgy;
    if (isPrintMode(await ports.argvOf(agyPid))) return REFUSALS.printMode;
    if (await ports.readPolicy() === "off") return REFUSALS.policyOff;
    const found = await ports.findConversation({ conversationId: endpoint.conversationId, agyPid });
    if (found === null) return REFUSALS.noSession;
    const live = await ports.liveRelayFor({ runtimeDir: found.runtimeDir,
      conversationId: endpoint.conversationId });
    if (live) return live === UNVERIFIED ? REFUSALS.unverified : REFUSALS.alreadyRunning;
    const started = await ports.spawnRun({ env: cleanEnv(ports.env), payload: { ...endpoint, agyPid,
      runtimeDir: found.runtimeDir, workspaceId: found.workspaceId } });
    return started.ok ? "ACC: live delivery is running for this conversation."
      : `ACC: live delivery did not start (${started.reason}); peers still reach this `
        + "conversation at its next turn.";
  } catch {
    return FAILED;
  }
}

/**
 * Start the relay's `run` child with the endpoint on its stdin, and wait for its
 * one ready line.
 *
 * Never throws and never waits longer than it must: a child that cannot start,
 * closes its input before reading it, exits before it is ready, or says nothing
 * within the budget is a closed failure. Every stream gets an error listener,
 * because a write to a child that already exited fails with EPIPE, and an
 * unheard stream error would crash `start` inside the agent's turn.
 *
 * On Windows the default spawn is not this detached child. The agent's tool
 * shell runs inside a job that kills its members when the command returns, and
 * a detached Node child stays in that job: it prints the ready line and then
 * dies. An injected `spawn` keeps the body below so a test can still drive it.
 */
export function spawnRelay({ command, args, env, payload, readyMs = 10_000, spawn = nodeSpawn }) {
  if (process.platform === "win32" && spawn === nodeSpawn) {
    return spawnRelayOutsideJob({ command, args, env, payload, readyMs });
  }
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(command, args, { env, detached: true, windowsHide: true,
        stdio: ["pipe", "pipe", "ignore"] });
    } catch {
      resolve({ ok: false, reason: "could not start" });
      return;
    }
    let buffer = "";
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout?.destroy();
      child.stdin?.destroy();
      child.unref();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false,
      reason: `no ready line within ${readyMs / 1000} seconds` }), readyMs);
    child.stdout.on("data", chunk => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline === -1) return;
      try { finish(JSON.parse(buffer.slice(0, newline))); }
      catch { finish({ ok: false, reason: "unreadable ready line" }); }
    });
    child.stdout.on("error", () => finish({ ok: false, reason: "unreadable ready line" }));
    child.stdin.on("error", () => finish({ ok: false,
      reason: "the relay closed its input before reading it" }));
    child.on("error", () => finish({ ok: false, reason: "could not start" }));
    // After both pipes closed and the process exited: a ready line, if there
    // was one, has already settled this.
    child.on("close", () => finish({ ok: false, reason: "the relay exited before it was ready" }));
    child.stdin.end(JSON.stringify(payload));
  });
}
