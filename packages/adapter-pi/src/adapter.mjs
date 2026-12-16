import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, open, lstat, stat, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defaultRunner, defineAdapter, projectContext, projectContextResult, resolveExecutable, runExecutable,
  versionOrder } from "@agents-can-communicate/adapter-sdk";
import certification from "../certification.json" with { type: "json" };
import { endpointName, findEndpointFiles, loopback, probeWake, readPrivateEndpoints, readSessionOwner,
  readSmallJson, SESSION_ID, sessionOwnerStillRegistered, wakeHealth, wakeIdentity } from "./endpoint-store.mjs";
import { contextReads, denyOutcome, injectOutcome, launchOfHook, normalizePiHook } from "./hooks.mjs";

const CONTRACT = "pi-loopback-wake-v1";
const TRANSPORT = "pi-loopback";
const LEASE_MS = 120_000;
const PROFILE_DIR = "agents-can-communicate";
const ENDPOINT_NAME = "acc-wake";
const REF = /^pi_[a-f0-9]{32}$/;
const MESSAGE_ID = /^[A-Za-z0-9_-]{1,200}$/;

const homeOf = context => context?.home ?? os.homedir();
const profileOf = (home, env = {}) => typeof env.PI_CODING_AGENT_DIR === "string"
  && path.isAbsolute(env.PI_CODING_AGENT_DIR) ? env.PI_CODING_AGENT_DIR : path.join(home, ".pi", "agent");
const endpointsHome = (context, env) => path.join(profileOf(homeOf(context), env), ENDPOINT_NAME);
const pluginHome = (home, env = {}) => path.join(profileOf(home, env), "extensions", PROFILE_DIR);
const runtimeEndpoints = runtimeDir => path.join(runtimeDir, "pi-native-endpoints");
const stableVersion = value => typeof value === "string" && versionOrder(value) !== null;
async function sameDirectory(left, right) {
  if (typeof left !== "string" || typeof right !== "string"
    || !path.isAbsolute(left) || !path.isAbsolute(right)) return false;
  try {
    const [a, b] = await Promise.all([stat(left, { bigint: true }), stat(right, { bigint: true })]);
    return a.isDirectory() && b.isDirectory() && a.dev === b.dev && a.ino === b.ino;
  } catch { return false; }
}

function participantForSession(event) {
  return SESSION_ID.test(event?.sessionId ?? "") ? `pi-${event.sessionId}` : null;
}

// Both paths use a launch record in the ACC data store holding the inbox.
// A wake record only identifies a transport, never the session owner.
async function authorizeMcpSession({ launch, target, clientPid, dataHome, timeoutMs }) {
  const file = launch === undefined ? target?.instance : launch?.file;
  const key = typeof file === "string" && endpointName(file);
  if (!key || key.pid !== clientPid || !path.isAbsolute(target?.cwd ?? "")
    || (launch !== undefined && !/^[a-f0-9]{64}$/.test(launch?.credential ?? ""))) return null;
  const record = await readSessionOwner(dataHome, file, timeoutMs);
  if (!record || !await sameDirectory(record.cwd, target.cwd)) return null;
  if (launch === undefined) {
    if (target.sessionId !== key.sessionId || !await sameDirectory(target.wakeDir, record.wakeDir)) return null;
  } else if (!timingSafeEqual(Buffer.from(record.credentialHash, "hex"),
    Buffer.from(wakeIdentity(launch.credential), "hex"))) return null;
  return { event: { sessionId: key.sessionId, cwd: record.cwd, wakeDir: record.wakeDir },
    participantId: participantForSession(key), instance: file, workspaceId: record.workspaceId,
    ...(stableVersion(record.clientVersion) ? { clientVersion: record.clientVersion } : {}) };
}

function isMcpSessionOwnerActive({ dataHome, instance, sessionId, clientPid }) {
  return sessionOwnerStillRegistered(dataHome, instance, sessionId, clientPid);
}

const closed = (clientVersion, reasonCode) => ({ supported: false,
  clientVersion: clientVersion ?? null, protocolContract: CONTRACT, modes: [],
  opaqueEndpointRef: null, leaseUntil: null, reasonCode });
const handshake = (record, now) => ({ supported: true, clientVersion: record.clientVersion,
  protocolContract: CONTRACT, modes: ["livePush"], opaqueEndpointRef: record.endpointId,
  leaseUntil: new Date(now() + LEASE_MS).toISOString(), reasonCode: null });

async function writeBoundEndpoint(runtimeDir, record) {
  if (typeof runtimeDir !== "string" || !path.isAbsolute(runtimeDir)) throw new Error("invalid runtime directory");
  const dir = runtimeEndpoints(runtimeDir);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const info = await lstat(dir);
  if (!info.isDirectory()) throw new Error("invalid endpoint directory");
  const file = path.join(dir, `${record.endpointId}.json`);
  const handle = await open(file, "wx", 0o600);
  try { await handle.writeFile(`${JSON.stringify(record)}\n`, "utf8"); }
  finally { await handle.close(); }
}

async function readBoundEndpoint(runtimeDir, endpointId) {
  if (typeof runtimeDir !== "string" || !path.isAbsolute(runtimeDir) || !REF.test(endpointId ?? "")) return null;
  const bound = await readSmallJson(path.join(runtimeEndpoints(runtimeDir), `${endpointId}.json`));
  if (bound?.endpointId !== endpointId || bound.protocolContract !== CONTRACT
    || !stableVersion(bound.clientVersion) || typeof bound.sourceFile !== "string"
    || !path.isAbsolute(bound.sourceFile) || !/^[a-f0-9]{64}$/.test(bound.identity ?? "")) return null;
  const [entry] = await readPrivateEndpoints(path.dirname(bound.sourceFile), [bound.sourceFile]);
  return entry && wakeIdentity(entry.record.token) === bound.identity
    ? { ...entry.record, endpointId, clientVersion: bound.clientVersion } : null;
}

async function readServingVersion(realExecutable, timeoutMs) {
  try {
    const result = await runExecutable(realExecutable, ["--version"], { timeout: timeoutMs });
    return /(?:^|\s)(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)(?:\s|$)/m
      .exec(`${result.stdout}\n${result.stderr}`)?.[1] ?? null;
  } catch { return null; }
}

export async function probeNativeDelivery({ realExecutable, timeoutMs = 1_000 } = {}) {
  if (typeof realExecutable !== "string" || realExecutable === "") {
    return { supported: false, clientVersion: null, protocolContract: CONTRACT,
      executableFingerprint: null, modes: [], reasonCode: "feature_probe_failed" };
  }
  const clientVersion = await readServingVersion(realExecutable, timeoutMs);
  if (!stableVersion(clientVersion)) return { supported: false, clientVersion,
    protocolContract: CONTRACT, executableFingerprint: null, modes: [], reasonCode: "feature_probe_failed" };
  return { supported: true, clientVersion, protocolContract: CONTRACT,
    executableFingerprint: null, modes: ["livePush"], reasonCode: null };
}

export function planNativeActivation({ detection }) {
  if (typeof detection?.realExecutable !== "string" || detection.realExecutable === "") {
    return { eligible: false, reasonCode: "feature_probe_failed", mechanisms: [] };
  }
  return { eligible: true, reasonCode: null, mechanisms: [{ kind: "native-service",
    serviceId: "pi-acc-wake-extension", preExisting: true, applyCommand: null, teardownCommand: null }] };
}

export async function discoverNativeSessions({ env = process.env, timeoutMs = 1_000,
  context = null } = {}) {
  const dir = endpointsHome(context, env);
  const stop = Date.now() + timeoutMs;
  const files = await findEndpointFiles(dir);
  const entries = await readPrivateEndpoints(dir, files, { timeoutMs: Math.max(1, stop - Date.now()) });
  const candidates = [];
  for (let i = 0; i < entries.length && Date.now() < stop; i += 8) {
    const batch = await Promise.all(entries.slice(i, i + 8).map(async ({ file, record }) =>
      await probeWake(record, Math.max(1, stop - Date.now())) ? {
        sessionId: record.sessionId, cwd: record.cwd, clientPid: record.pid, instance: path.basename(file), wakeDir: dir,
      } : null));
    candidates.push(...batch.filter(Boolean));
  }
  return candidates;
}

export async function bindNativeSession({ event, clientPid, clientVersion, runtimeDir,
  env = process.env, now = Date.now, timeoutMs = 1_500, context = null } = {}) {
  if (!Number.isInteger(clientPid) || clientPid <= 0) return closed(clientVersion, "client_process_unknown");
  if (!stableVersion(clientVersion)) return closed(clientVersion, "version_unavailable");
  if (!SESSION_ID.test(event?.sessionId ?? "")) return closed(clientVersion, "handshake_failed");
  const dir = event.wakeDir ?? endpointsHome(context, env);
  const stop = Date.now() + timeoutMs;
  const exact = typeof event.instance === "string" && endpointName(event.instance);
  const files = exact ? [path.join(dir, event.instance)]
    : await findEndpointFiles(dir, { sessionId: event.sessionId, pid: clientPid, limit: 8 });
  const entries = await readPrivateEndpoints(dir, files, { timeoutMs: Math.max(1, stop - Date.now()) });
  const matching = (await Promise.all(entries.map(async entry => entry.record.sessionId === event.sessionId
    && entry.record.pid === clientPid && entry.record.cwd === event.cwd
    && Date.now() < stop && await probeWake(entry.record, Math.max(1, stop - Date.now()))
    ? entry : null))).filter(Boolean);
  if (matching.length !== 1) return closed(clientVersion, "handshake_failed");
  const source = matching[0];
  // The runtime record is a reference, never a second copy of the bearer token.
  const endpoint = { sourceFile: source.file, identity: wakeIdentity(source.record.token),
    clientVersion, endpointId: `pi_${randomBytes(16).toString("hex")}`, protocolContract: CONTRACT };
  try { await writeBoundEndpoint(runtimeDir, endpoint); }
  catch { return closed(clientVersion, "handshake_failed"); }
  return handshake(endpoint, now);
}

export async function refreshNativeSession({ binding, runtimeDir, now = Date.now, send } = {}) {
  const endpoint = await readBoundEndpoint(runtimeDir, binding?.opaqueEndpointRef);
  const health = endpoint === null ? "unavailable" : await wakeHealth(endpoint, { send });
  return health === "serving" ? handshake(endpoint, now) : closed(binding?.clientVersion,
    health === "denied" ? "transport_permission_denied" : "handshake_failed");
}

export async function retireNativeSession({ binding, runtimeDir } = {}) {
  const endpointId = binding?.opaqueEndpointRef;
  if (!REF.test(endpointId ?? "") || typeof runtimeDir !== "string" || !path.isAbsolute(runtimeDir)) return;
  await rm(path.join(runtimeEndpoints(runtimeDir), `${endpointId}.json`), { force: true }).catch(() => {});
}

export async function offerMessage({ binding, message, runtimeDir, timeoutMs = 1_500, send } = {}) {
  const refused = safeErrorCode => ({ accepted: false, transport: TRANSPORT,
    clientVersion: binding?.clientVersion ?? null, safeErrorCode });
  if (!MESSAGE_ID.test(message?.messageId ?? "")) return refused("transport_rejected");
  const stop = Date.now() + timeoutMs;
  const endpoint = await readBoundEndpoint(runtimeDir, binding?.opaqueEndpointRef);
  const remaining = () => Math.max(1, stop - Date.now());
  if (endpoint === null || Date.now() >= stop) return refused("recipient_unavailable");
  const health = await wakeHealth(endpoint, { timeoutMs: remaining(), send });
  // A sandboxed sender, such as a Codex command, can be refused the connection
  // to a Pi session that is there. Its skill retries only for this code.
  if (health !== "serving") {
    return refused(health === "denied" ? "transport_permission_denied" : "recipient_unavailable");
  }
  const response = await loopback(endpoint, "/wake", {
    body: JSON.stringify({ messageId: message.messageId }), timeoutMs: remaining(), send,
  });
  if (response?.denied) return refused("transport_permission_denied");
  if (response?.status !== 202) return refused(response?.status === 401 ? "delivery_disabled" : "transport_rejected");
  return { accepted: true, transport: TRANSPORT, clientVersion: endpoint.clientVersion };
}

async function isInstalled(home, env = {}) {
  const target = pluginHome(home, env);
  if (!(await lstat(target).catch(() => null))?.isDirectory()) return false;
  const manifest = await readSmallJson(path.join(target, "package.json"));
  return manifest?.name === "agents-can-communicate-pi";
}

const extensionBundle = fileURLToPath(new URL("../extension/", import.meta.url));
const endpointModule = fileURLToPath(new URL("./endpoint-store.mjs", import.meta.url));

async function detectPi({ home, env = process.env }) {
  const pathEnv = Object.entries(env).find(([key]) => key.toUpperCase() === "PATH")?.[1] ?? "";
  const realExecutable = await resolveExecutable("pi", { pathEnv, pathExt: env.PATHEXT,
    platform: process.platform });
  if (realExecutable === null) return { ok: false, realExecutable: null,
    diagnostics: ["pi is not on PATH"] };
  let result;
  try { result = await runExecutable(realExecutable, ["--version"], { timeout: 3_000 }, { env }); }
  catch { return { ok: false, realExecutable, diagnostics: ["pi version probe failed"] }; }
  const text = `${result.stdout}\n${result.stderr}`;
  const version = /\b(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\b/.exec(text)?.[1] ?? null;
  return { ok: true, realExecutable, version,
    diagnostics: ["Pi executable found", `Pi wake extension: ${await isInstalled(home, env) ? "installed" : "not installed"}`] };
}

function planInstall({ home, env = process.env }) { return [{ path: pluginHome(home, env), kind: "tree" }]; }
async function install({ home, env = process.env, runner = defaultRunner(), dataHome }) {
  const target = pluginHome(home, env);
  await mkdir(path.dirname(target), { recursive: true });
  const existing = await lstat(target).catch(() => null);
  if (existing && !await isInstalled(home, env)) {
    return { ok: false, changes: [], diagnostics: [`refusing to overwrite existing Pi extension directory: ${target}`] };
  }
  const { cp } = await import("node:fs/promises");
  await rm(target, { recursive: true, force: true });
  await cp(extensionBundle, target, { recursive: true });
  const launcher = { command: process.execPath, entry: path.join(path.dirname(runner), "acc-mcp.mjs"),
    hook: runner, endpointModule, dataHome };
  await writeFile(path.join(target, "launcher.json"), `${JSON.stringify(launcher)}\n`);
  return { ok: true, changes: [target], diagnostics: ["Pi wake extension installed; reload open Pi sessions"] };
}
async function uninstall({ home, env = process.env, keep = [] }) {
  const target = pluginHome(home, env);
  if (keep.some(item => item === target || target.startsWith(`${item}${path.sep}`))) {
    return { ok: true, changes: [], diagnostics: [`kept modified Pi extension tree: ${target}`] };
  }
  await rm(target, { recursive: true, force: true });
  return { ok: true, changes: [target], diagnostics: [] };
}

export function createPiAdapter() {
  return defineAdapter({
    id: "pi",
    displayName: "Pi",
    client: { command: "pi", certificationName: "pi", versionArgs: ["--version"] },
    certification,
    capabilities: {
      lifecycle: { sessionStart: true, sessionEnd: true },
      context: { beforeTurnInjection: true },
      guards: { beforeWrite: true, beforeShell: true },
      delivery: { nextTurn: true, livePush: true },
    },
    // Cold PowerShell ACL checks exceeded the generic 750 ms handshake budget
    // in the installed Windows runtime. Others retain the ordinary budget.
    ...(process.platform === "win32" ? { nativeBindTimeoutMs: 1_500 } : {}),
    nativeDelivery: { minimum: "1.8.0", anchors: [{ version: "1.8.0", protocolContract: CONTRACT }],
      knownBad: [], activationKinds: ["native-service"], policySource: "installation-record", offerKind: "wake" },
    deliveryFallback: { diagnostic: "Pi live delivery uses its local ACC wake extension; durable ACC inbox remains available" },
    participantForSession,
    launchOfHook,
    ownerArguments: false,
    contextReads,
    authorizeMcpSession,
    isMcpSessionOwnerActive,
    startSession: async () => ({ ok: true, changes: [], diagnostics: [] }),
    endSession: async () => ({ ok: true, changes: [], diagnostics: [] }),
    guardWrite: async () => ({ ok: true, changes: [], diagnostics: [] }),
    guardShell: async () => ({ ok: true, changes: [], diagnostics: [] }),
    planInstall,
    detect: detectPi,
    install,
    uninstall,
    doctor: async context => {
      const result = await detectPi(context);
      return { ok: result.ok, changes: [], diagnostics: result.diagnostics };
    },
    probeNativeDelivery,
    planNativeActivation,
    bindNativeSession,
    refreshNativeSession,
    retireNativeSession,
    offerMessage,
    discoverNativeSessions,
    // No inboundLoopback, although Pi listens on 127.0.0.1. Codex permits that
    // address only through its own proxy, and the wake connects directly, so the
    // rule would open every local service to a command and still not wake Pi.
    normalizeHook: normalizePiHook,
    denyOutcome,
    injectOutcome,
    renderContext: (sync, options) => projectContext(sync, { ...options, reads: contextReads }),
    renderContextResult: (sync, options) => projectContextResult(sync, { ...options, reads: contextReads }),
  });
}
