import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { clearSessionBinding, storeSessionBinding } from "@agents-can-communicate/adapter-sdk";
import { createCoordinationService } from "@agents-can-communicate/core";
import { recordInstall } from "@agents-can-communicate/installer";
import { openFilesystemStore } from "@agents-can-communicate/storage-filesystem";

import { retireNativeOwner } from "../src/session-lifecycle.mjs";
import { ownedSession, participantFor, registerDiscoveredSessions, registerNativeSession, runHook }
  from "../src/runner.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";
import { createFakeIds } from "../../../tests/helpers/memory-store.mjs";
import { slowClock } from "../../../tests/helpers/slow-clock.mjs";

const platform = `${process.platform}-${process.arch}`;
// A live process, so presence reads the session as alive: the test's own.
const DAEMON = process.pid;

// A client whose hooks run under a long-lived service, as Codex's run under its
// app-server daemon: the process table leads from the hook to that service.
function daemonHosted(binds) {
  return {
    id: "hosted",
    client: { command: "hosted", certificationName: "hosted", versionArgs: ["--version"] },
    capabilities: { lifecycle: { sessionStart: true, sessionEnd: true }, delivery: { nextTurn: true } },
    certification: { evidence: [{ client: "hosted", version: "1.0.0", platform,
      capability: "delivery.nextTurn", result: "pass" }] },
    nativeDelivery: { minimum: "1.0.0",
      anchors: [{ version: "1.0.0", protocolContract: "hosted-v1" }], knownBad: [],
      activationKinds: ["native-service"], policySource: "installation-record" },
    bindNativeSession: async input => { binds.push(input); return { supported: false,
      clientVersion: "1.0.0", protocolContract: "hosted-v1", modes: [], opaqueEndpointRef: null,
      leaseUntil: null, reasonCode: "native_session_unavailable" }; },
    normalizeHook: payload => payload,
    injectOutcome: text => ({ stdout: text, stderr: "", exitCode: 0 }),
    renderContext: () => "",
    renderContextResult: () => ({ text: "", offeredMessageIds: [], includedAttentionIds: [] }),
  };
}

async function setup(t) {
  // Registration, discovery and the native handshake each have a limit a loaded
  // machine can spend. Only the two budget cases below are about one, and they
  // move this clock over it.
  const clock = slowClock(t);
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-register-")));
  const dataHome = await realpath(await mkdtemp(path.join(tmpdir(), "acc-register-data-")));
  t.after(() => Promise.all([removeFixture(root),
    removeFixture(dataHome)]));
  await recordInstall({ dataHome, adapterId: "hosted", version: "1.0.0", artifacts: [],
    deliveryPolicy: "actionable" });
  const binds = [];
  const adapters = { hosted: daemonHosted(binds) };
  const register = (overrides = {}) => registerNativeSession({ adapterId: "hosted", adapters,
    event: { sessionId: "thread-1", cwd: root }, clientPid: DAEMON, dataHome,
    env: { HOME: "/Users/someone" }, probeClientVersion: async () => "1.0.0", platform,
    ...overrides });
  // The chat's first real hook, run by its daemon.
  const hook = kind => runHook({ includeSessions: true, adapterId: "hosted", adapters,
    payload: { kind, sessionId: "thread-1", cwd: root, model: null, parentSessionId: null,
      tool: null, targets: [] },
    dataHome, env: { HOME: "/Users/someone" },
    readProcessTable: async () => new Map([[DAEMON, { comm: "hosted", ppid: 1 }]]),
    probeClientVersion: async () => "1.0.0", platform });
  return { clock, root, dataHome, binds, adapters, register, hook };
}

test("a chat is registered with the participant and process its own hook would record", async t => {
  const h = await setup(t);
  const registered = await h.register();
  assert.equal(registered.registered, true);
  assert.equal(registered.participantId, participantFor("hosted", "thread-1"));
  assert.equal(h.binds.length, 1, "the native binding is attempted as at SessionStart");
  assert.equal(h.binds[0].clientPid, DAEMON);
  assert.equal(h.binds[0].event.sessionId, "thread-1");
  const pins = await readdir(path.join(h.dataHome, "acc", "runtime", "pins")).catch(() => []);
  assert.deepEqual(pins, [], "no pin: the first real hook writes its own");
});

test("the chat's first real hook adopts the registered session", async t => {
  const h = await setup(t);
  const registered = await h.register();
  const started = await h.hook("sessionStart");
  assert.equal(started.failed, undefined, started.reason);
  const mine = started.sessions.filter(item => item.participantId === registered.participantId);
  assert.deepEqual(mine.map(item => item.sessionId), [registered.sessionId]);
});

test("a chat that already has a session is left alone", async t => {
  const h = await setup(t);
  await h.hook("sessionStart");
  assert.equal((await h.register()).registered, false);
  const first = await setup(t);
  const once = await first.register();
  const again = await first.register();
  assert.equal(again.registered, false);
  assert.equal(first.binds.length, 1);
  assert.ok(once.sessionId);
});

test("an opted-in adapter resolves only its exact native generation across launches", async t => {
  const h = await setup(t);
  const hosted = daemonHosted(h.binds);
  const participantId = "shared_thread";
  hosted.participantForSession = () => participantId;
  hosted.authorizeMcpSession = async ({ launch, target }) => ({
    participantId, instance: launch?.instance ?? target.instance,
    event: { sessionId: "thread-1", cwd: target.cwd },
  });
  const event = { sessionId: "thread-1", cwd: h.root, instance: "launch-1" };
  const register = overrides => h.register({ adapters: { hosted }, event, ...overrides });
  const discovered = await register({});
  assert.equal(discovered.registered, true);
  assert.equal(discovered.ownerToken, "launch-1");
  for (const [index, instance] of ["launch-1", "launch-2", "launch-2"].entries()) {
    const result = await register({ mcpLaunch: { instance } });
    assert.equal(result.sessionId, discovered.sessionId);
    assert.equal(result.generation, discovered.generation);
    assert.equal(result.ownerToken, instance);
    assert.equal(h.binds.length, index + 2, "retry a missing binding or refresh it after a new launch");
    assert.equal(h.binds.at(-1).clientPid, DAEMON);
  }
});

test("a relinquished Pi launch does not block another live process from resuming the same session", async t => {
  const h = await setup(t);
  const participantId = "pi_thread-1";
  const hosted = h.adapters.hosted;
  hosted.participantForSession = () => participantId;
  hosted.authorizeMcpSession = async ({ launch, target }) => ({ participantId,
    instance: launch.instance, event: { sessionId: "thread-1", cwd: target.cwd } });
  let previousOwnerActive = true;
  hosted.isMcpSessionOwnerActive = async () => previousOwnerActive;
  const startPrior = () => h.register({ mcpLaunch: { instance: "launch-before-switch" },
    event: { sessionId: "thread-1", cwd: h.root }, clientPid: DAEMON });
  const prior = await startPrior();
  assert.equal(prior.registered, true);

  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
  await new Promise((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });
  t.after(() => child.kill());
  const resume = (clientPid = child.pid) => h.register({ mcpLaunch: { instance: "launch-after-resume" },
    event: { sessionId: "thread-1", cwd: h.root }, clientPid });
  assert.deepEqual(await resume(DAEMON), { registered: false, reason: "owner_still_running" });
  assert.deepEqual(await resume(), { registered: false, reason: "owner_still_running" });
  previousOwnerActive = false; // Pi switched sessions and revoked the prior launch record.
  const resumed = await resume();
  assert.equal(resumed.registered, true);
  assert.equal(resumed.sessionId, prior.sessionId);
  assert.equal(resumed.generation, prior.generation);
  assert.equal(resumed.ownerToken, "launch-after-resume");

  // Model a crash after publishing the session's new owner and before
  // replacing the binding. Its older bytes must not authorize another switch.
  previousOwnerActive = true;
  await storeSessionBinding({ runtimeDir: path.join(h.dataHome, "acc", "workspaces", prior.workspaceId),
    harnessSessionId: "native:hosted:thread-1", accSessionId: prior.sessionId, generation: prior.generation,
    clientInstance: prior.ownerToken, clientPid: DAEMON });
  assert.deepEqual(await startPrior(), { registered: false, reason: "owner_still_running" });
  const retried = await resume();
  assert.equal(retried.sessionId, prior.sessionId);
  assert.equal(retried.ownerToken, resumed.ownerToken);
});

test("a superseded launch stays retired after its successor finishes", async t => {
  const h = await setup(t);
  const participantId = "pi_thread-1";
  const hosted = h.adapters.hosted;
  hosted.participantForSession = () => participantId;
  // All three launches still have verifiable credentials after finish.
  hosted.authorizeMcpSession = async ({ launch, target }) => ({ participantId,
    instance: launch.instance, event: { sessionId: "thread-1", cwd: target.cwd } });
  const register = (instance, overrides = {}) => h.register({ mcpLaunch: { instance }, ...overrides });
  const first = await register("launch-one");
  assert.equal(first.registered, true);
  const { workspaceId } = first;
  const clock = { now: () => new Date().toISOString() };
  const ids = createFakeIds();
  const store = await openFilesystemStore({ root: path.join(h.dataHome, "acc", "workspaces", workspaceId),
    workspaceId, clock, ids });
  const service = createCoordinationService({ store, clock, ids });
  const finish = owner => service.finishSession({ ...owner,
    clientMessageId: `client_${owner.ownerToken}`, goal: "finished" });

  const firstFinish = await finish(first);
  const interrupted = await register("launch-two", { probeClientVersion() { throw new Error("interrupted"); } });
  assert.equal(interrupted.registered, false);
  const firstRetry = await register(first.ownerToken);
  assert.equal((await finish(firstRetry)).message.messageId, firstFinish.message.messageId);

  const second = await register("launch-two");
  assert.equal(second.registered, true);
  assert.notEqual(second.sessionId, first.sessionId);
  const finished = await finish(second);
  const retry = await register(second.ownerToken);
  assert.equal(retry.sessionId, second.sessionId);
  assert.equal((await finish(retry)).message.messageId, finished.message.messageId);
  assert.deepEqual(await register(first.ownerToken), { registered: false, reason: "owner_retired" });

  const third = await register("launch-three");
  assert.equal(third.registered, true);
  await finish(third);
  for (const old of [first, second]) {
    assert.deepEqual(await register(old.ownerToken), { registered: false, reason: "owner_retired" });
  }
});

test("a successor stopped before its session opens leaves the prior launch its finish retry", async t => {
  const h = await setup(t);
  const participantId = "pi_thread-1";
  const hosted = h.adapters.hosted;
  let stopAfterProvisional = false;
  let asked = 0;
  // The runner names the participant a second time right after it has written
  // the provisional binding and right before it opens the session.
  hosted.participantForSession = () => {
    asked += 1;
    if (stopAfterProvisional && asked === 2) throw new Error("stopped");
    return participantId;
  };
  hosted.authorizeMcpSession = async ({ launch, target }) => ({ participantId,
    instance: launch.instance, event: { sessionId: "thread-1", cwd: target.cwd } });
  const register = instance => { asked = 0; return h.register({ mcpLaunch: { instance } }); };
  const first = await register("launch-one");
  const runtimeDir = path.join(h.dataHome, "acc", "workspaces", first.workspaceId);
  const clock = { now: () => new Date().toISOString() };
  const ids = createFakeIds();
  const store = await openFilesystemStore({ root: runtimeDir, workspaceId: first.workspaceId, clock, ids });
  const service = createCoordinationService({ store, clock, ids });
  const finish = owner => service.finishSession({ ...owner, clientMessageId: "client_finish", goal: "finished" });
  const finished = await finish(first);

  stopAfterProvisional = true;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    assert.equal((await register("launch-two")).registered, false);
    assert.equal(asked, 2, "the successor stopped after its provisional binding");
  }
  stopAfterProvisional = false;

  const retry = await register("launch-one");
  assert.equal(retry.sessionId, first.sessionId);
  assert.equal((await finish(retry)).message.messageId, finished.message.messageId);
  assert.equal((await service.locateSession(first.sessionId, first.workspaceId)).record.state, "closed");

  const second = await register("launch-two");
  assert.notEqual(second.sessionId, first.sessionId);
  assert.equal((await register("launch-one")).registered, false,
    "once the successor has its session the prior launch is done");
});

test("a lost native binding is rebuilt to the exact session, its claims and its owner", async t => {
  const h = await setup(t);
  const hosted = h.adapters.hosted;
  hosted.participantForSession = () => "pi_thread-1";
  hosted.authorizeMcpSession = async ({ launch, target }) => ({ participantId: "pi_thread-1",
    instance: launch.instance, event: { sessionId: "thread-1", cwd: target.cwd } });
  let previousOwnerActive = true;
  hosted.isMcpSessionOwnerActive = async () => previousOwnerActive;
  const register = instance => h.register({ mcpLaunch: { instance } });
  const first = await register("launch-one");
  const runtimeDir = path.join(h.dataHome, "acc", "workspaces", first.workspaceId);
  const clear = () => clearSessionBinding({ runtimeDir, harnessSessionId: "native:hosted:thread-1" });
  const clock = { now: () => new Date().toISOString() };
  const ids = createFakeIds();
  const store = await openFilesystemStore({ root: runtimeDir, workspaceId: first.workspaceId, clock, ids });
  const service = createCoordinationService({ store, clock, ids });
  // An ordinary session at the same address, with no verified launch behind it.
  await service.openSession({ workspaceId: first.workspaceId, participantId: first.participantId,
    displayName: "squatter", harness: "hosted", heartbeatCadenceMs: 60_000 });
  const claim = await service.acquireClaim({ ...first, resource: "file:a.md", reason: "edit" });

  await clear();
  const same = await register("launch-one");
  assert.equal(same.sessionId, first.sessionId);
  assert.equal(same.generation, first.generation);
  await service.releaseClaim({ ...same, claimId: claim.claimId });

  await clear();
  assert.deepEqual(await register("launch-two"), { registered: false, reason: "owner_still_running" },
    "losing the binding does not hide a launch that still owns the session");
  previousOwnerActive = false;
  await clear();
  const successor = await register("launch-two");
  assert.equal(successor.sessionId, first.sessionId);

  const input = { clientMessageId: "client_finish", goal: "finished" };
  const finished = await service.finishSession({ ...successor, ...input });
  await clear();
  const retry = await register("launch-two");
  assert.equal((await service.finishSession({ ...retry, ...input })).message.messageId, finished.message.messageId);
});

test("a launch authorized for another workspace is refused", async t => {
  const h = await setup(t);
  const hosted = h.adapters.hosted;
  let authorized = "workspace_other";
  hosted.participantForSession = () => "pi_thread-1";
  hosted.authorizeMcpSession = async ({ launch, target }) => ({ participantId: "pi_thread-1",
    instance: launch.instance, workspaceId: authorized, event: { sessionId: "thread-1", cwd: target.cwd } });
  const register = () => h.register({ mcpLaunch: { instance: "launch-one" } });
  assert.deepEqual(await register(), { registered: false, reason: "unauthorized" });
  const workspaceOf = async (cwd, sessionId) => (await h.register({ event: { sessionId, cwd },
    adapters: { hosted: daemonHosted([]) } })).workspaceId;
  authorized = await workspaceOf(h.root, "thread-2");
  assert.equal((await register()).registered, true);

  // One session ID enrolled in a second workspace gets that workspace's inbox.
  const elsewhere = path.join(h.root, "elsewhere");
  await mkdir(elsewhere);
  authorized = await workspaceOf(elsewhere, "thread-3");
  const second = await h.register({ mcpLaunch: { instance: "launch-two" },
    event: { sessionId: "thread-1", cwd: elsewhere } });
  assert.equal(second.workspaceId, authorized);
});

test("a rebuilt binding follows the handoffs, not the clock", async t => {
  const h = await setup(t);
  const hosted = h.adapters.hosted;
  hosted.participantForSession = () => "pi_thread-1";
  hosted.authorizeMcpSession = async ({ launch, target }) => ({ participantId: "pi_thread-1",
    instance: launch.instance, event: { sessionId: "thread-1", cwd: target.cwd } });
  let now = "2026-10-02T00:00:00.000Z";
  const clock = { now: () => now };
  const ids = createFakeIds();
  const register = instance => h.register({ mcpLaunch: { instance }, runtime: { clock, ids } });
  const first = await register("launch-one");
  const runtimeDir = path.join(h.dataHome, "acc", "workspaces", first.workspaceId);
  const store = await openFilesystemStore({ root: runtimeDir, workspaceId: first.workspaceId, clock, ids });
  const service = createCoordinationService({ store, clock, ids });
  const finish = owner => service.finishSession({ ...owner, clientMessageId: `client_${owner.ownerToken}`, goal: "done" });
  await finish(first);
  now = "2026-10-01T00:00:00.000Z";
  const second = await register("launch-two");
  const finished = await finish(second);
  await clearSessionBinding({ runtimeDir, harnessSessionId: "native:hosted:thread-1" });
  const retry = await register("launch-two");
  assert.equal(retry.sessionId, second.sessionId);
  assert.equal((await finish(retry)).message.messageId, finished.message.messageId);
});

test("a session promoted to durable storage during recovery is still found", async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-owned-")));
  t.after(() => removeFixture(root));
  const record = { sessionId: "session_1", generation: "generation_1", harness: "hosted",
    participantId: "pi_thread-1", state: "open", startedAt: "2026-10-01T00:00:00.000Z", pid: 42,
    extensions: { ownerToken: "launch-one" } };
  // Whichever tier is read first, the promotion completes right after it.
  let promoted = false;
  const read = value => { promoted = true; return value; };
  const store = { stateRecord: async () => null,
    ephemeral: { get: async () => ({}), list: async () => read(promoted ? [] : [record]) },
    snapshot: async () => read({ sessions: promoted ? [record] : [] }) };
  const found = await ownedSession({ store, workspaceId: "workspace_1", adapterId: "hosted",
    participantId: "pi_thread-1", lifecycle: { root, sessionId: "native:hosted:thread-1" }, deadline: Date.now() + 60_000 });
  assert.equal(found?.accSessionId, "session_1");
  await assert.rejects(ownedSession({ store, workspaceId: "workspace_1", adapterId: "hosted",
    participantId: "pi_thread-1", lifecycle: { root, sessionId: "native:hosted:thread-1" }, deadline: Date.now() - 1 }),
  /deadline|budget/, "recovery stops at the registration deadline");
});

test("recovery picks the same session in whatever order the store lists them", async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-owned-")));
  t.after(() => removeFixture(root));
  const lifecycle = { root, sessionId: "native:hosted:thread-1" };
  await retireNativeOwner({ ...lifecycle, instance: "retired" });
  const session = (sessionId, ownerToken, state, startedAt) => ({ sessionId, generation: `generation_${sessionId}`,
    harness: "hosted", participantId: "pi_thread-1", state, startedAt, pid: 42, extensions: { ownerToken } });
  const pick = async sessions => (await ownedSession({ store: { stateRecord: async () => ({}),
    ephemeral: { get: async () => null, list: async () => [] }, snapshot: async () => ({ sessions }) },
  workspaceId: "workspace_1", adapterId: "hosted", participantId: "pi_thread-1", lifecycle,
  deadline: Date.now() + 60_000 })).accSessionId;
  for (const [expected, other] of [
    [session("current", "current", "closed", "2026-10-01T00:00:00.000Z"),
      session("past", "retired", "open", "2026-10-03T00:00:00.000Z")],
    [session("running", "current", "open", "2026-10-01T00:00:00.000Z"),
      session("finished", "other", "closed", "2026-10-03T00:00:00.000Z")],
    [session("later", "current", "open", "2026-10-03T00:00:00.000Z"),
      session("earlier", "other", "open", "2026-10-01T00:00:00.000Z")],
  ]) {
    assert.equal(await pick([expected, other]), expected.sessionId);
    assert.equal(await pick([other, expected]), expected.sessionId);
  }
});

test("the caller's own participant name never names the chat", async t => {
  const h = await setup(t);
  const registered = await h.register({ env: { HOME: "/Users/someone", ACC_PARTICIPANT: "reviewer" } });
  assert.equal(registered.participantId, participantFor("hosted", "thread-1"));
});

test("a chat in another workspace is not registered", async t => {
  const h = await setup(t);
  const result = await h.register({ workspaceId: "workspace_somewhere_else" });
  assert.equal(result.registered, false);
  assert.equal(h.binds.length, 0);
});

test("discovery registers what an installed adapter found in this workspace", async t => {
  const h = await setup(t);
  // The workspace this root resolves to, learned from a registration there.
  const { workspaceId } = await h.register({ event: { sessionId: "thread-0", cwd: h.root } });
  const found = [{ sessionId: "thread-1", cwd: h.root, clientPid: DAEMON }];
  const adapter = { ...daemonHosted(h.binds), discoverNativeSessions: async () => found };
  const discover = id => registerDiscoveredSessions({ adapters: { hosted: adapter },
    workspaceId: id, dataHome: h.dataHome, env: { HOME: "/Users/someone" },
    probeClientVersion: async () => "1.0.0", platform });
  assert.deepEqual(await discover("workspace_somewhere_else"), [],
    "another workspace's chats are not this caller's to register");
  const result = await discover(workspaceId);
  assert.deepEqual(result.map(item => item.participantId), [participantFor("hosted", "thread-1")]);
  assert.deepEqual(await discover(workspaceId), [], "a registered chat is not registered twice");
});

test("discovery asks no adapter that is not installed and survives one that fails", async t => {
  const h = await setup(t);
  let asked = 0;
  const found = async () => { asked += 1; return [{ sessionId: "thread-1", cwd: h.root, clientPid: DAEMON }]; };
  const notInstalled = { ...daemonHosted(h.binds), id: "absent", discoverNativeSessions: found };
  const failing = { ...daemonHosted(h.binds), discoverNativeSessions: async () => { throw new Error("x"); } };
  assert.deepEqual(await registerDiscoveredSessions({ adapters: { absent: notInstalled },
    dataHome: h.dataHome, env: {} }), []);
  assert.equal(asked, 0);
  assert.deepEqual(await registerDiscoveredSessions({ adapters: { hosted: failing },
    dataHome: h.dataHome, env: {} }), []);
});

// Discovery is still waiting for `stall`, which never answers, when its 200 ms
// pass; it has to answer then, with nothing found and no other timer to wait for.
async function assertEndsWithBudget(h, discover) {
  let reached;
  const waiting = new Promise(resolve => { reached = resolve; });
  let answer;
  discover(() => { reached(); return new Promise(() => {}); }).then(result => { answer = result; });
  await waiting;
  h.clock.advance(200);
  await new Promise(resolve => { setImmediate(resolve); });
  assert.deepEqual(answer, []);
}

test("an adapter whose discovery never answers cannot hold status past the budget", async t => {
  const h = await setup(t);
  await assertEndsWithBudget(h, stall => registerDiscoveredSessions({ dataHome: h.dataHome, env: {},
    adapters: { hosted: { ...daemonHosted(h.binds), discoverNativeSessions: stall } }, budgetMs: 200 }));
});

test("discovery that loads adapters on demand loads the installed ones only", async t => {
  const h = await setup(t);
  const { workspaceId } = await h.register({ event: { sessionId: "thread-0", cwd: h.root } });
  const found = [{ sessionId: "thread-1", cwd: h.root, clientPid: DAEMON }];
  const adapter = { ...daemonHosted(h.binds), discoverNativeSessions: async () => found };
  const asked = [];
  const result = await registerDiscoveredSessions({ workspaceId, dataHome: h.dataHome,
    loadAdapters: async adapterIds => {
      asked.push(...adapterIds);
      return adapterIds.includes("hosted") ? { hosted: adapter } : {};
    },
    env: { HOME: "/Users/someone" }, probeClientVersion: async () => "1.0.0", platform });
  assert.deepEqual(asked, ["hosted"]);
  assert.deepEqual(result.map(item => item.participantId), [participantFor("hosted", "thread-1")]);
});

test("adapters that load past the budget cannot hold status either", async t => {
  const h = await setup(t);
  await assertEndsWithBudget(h, stall => registerDiscoveredSessions({ dataHome: h.dataHome, env: {},
    budgetMs: 200, loadAdapters: stall }));
  assert.deepEqual(await registerDiscoveredSessions({ dataHome: h.dataHome, env: {},
    loadAdapters: async () => { throw new Error("cannot load"); } }), []);
});
