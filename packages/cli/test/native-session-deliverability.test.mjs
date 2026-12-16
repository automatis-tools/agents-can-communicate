import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { nativeRemediation } from "../src/native-delivery-status.mjs";
import { describeNative } from "../src/doctor-command.mjs";
import { nativeSessionLines, updateNativeSessions } from "../src/native-session-diagnostics.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

// Doctor's old answer came from the binding record alone: present, policy on,
// lease not yet expired. That is handshake state, not deliverability, and on a
// machine where every send fell back to durable it still read "local transport
// active". These cases hold the report to what the receiver can actually take.

const NOW = "2026-09-02T12:00:00.000Z";
const LEASE = "2026-09-02T12:01:00.000Z";
const BOUND = "0.153.4";

async function runtimeDir(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "acc-doctor-deliverability-"));
  t.after(() => removeFixture(dir));
  return dir;
}

const entry = (runtime = "active") => ({ adapterId: "codex", displayName: "Codex CLI",
  present: true, installed: true,
  nativeDelivery: { eligibility: "eligible", configured: true, policy: "actionable",
    policySource: "installation-record", runtime, modes: ["livePush"],
    reasonCode: null, minimumVersion: "0.152.1", activation: "not_required",
    sessionPolicy: "actionable" } });

const service = (leaseUntil = LEASE) => ({
  locateSession: async sessionId => ({ record: { sessionId, state: "open",
    generation: "generation_a" } }),
  listDeliveryBindings: async () => [{ sessionId: "session_a", generation: "generation_a",
    adapterId: "codex", clientVersion: BOUND, availableModes: ["livePush"],
    livePolicy: "actionable", opaqueEndpointRef: "codex_endpoint_ref", leaseUntil }],
});

const status = (presence = "live") => ({ participants: [{ sessionId: "session_a",
  participantId: "reviewer", harness: "codex", presence }] });

const adapterThat = refreshNativeSession => ({ id: "codex", refreshNativeSession });

async function report(t, adapter, { leaseUntil, runtime, presence } = {}) {
  const adapters = [entry(runtime)];
  await updateNativeSessions(adapters, { service: service(leaseUntil), status: status(presence),
    root: await runtimeDir(t), now: NOW, registry: adapter === null ? [] : [adapter] });
  return { adapters, lines: nativeSessionLines(adapters) };
}

test("a binding whose receiver refuses is reported degraded, not as an active transport",
  async t => {
    // Everything the old rule looked at still says healthy: the binding is
    // there, livePush is offered, the policy is on and the lease has a minute
    // left. The receiver is the only thing that knows better.
    const { adapters, lines } = await report(t, adapterThat(async () => ({ supported: false,
      clientVersion: null, protocolContract: "codex-app-server-thread-queue-v1", modes: [],
      opaqueEndpointRef: null, leaseUntil: null, reasonCode: "handshake_version_mismatch" })));
    const [session] = adapters[0].nativeDelivery.sessions;
    assert.equal(session.runtime, "degraded");
    assert.deepEqual(session.delivery, { deliverable: false,
      reasonCode: "handshake_version_mismatch", clientVersion: null });
    // The adapter's own line is what a reader sees first, so it must stop
    // claiming health too.
    assert.equal(adapters[0].nativeDelivery.runtime, "degraded");
    assert.equal(describeNative(adapters[0].nativeDelivery),
      "available; enabled (actionable); channel unreachable");
    // The condition is named, in the vocabulary doctor already speaks, and so
    // is something to do about it.
    assert.match(lines[0], /no live delivery: the version now serving is below the captured/);
    assert.match(lines[0], /restart the client's local delivery service/);
    assert.match(nativeRemediation(adapters[0]).join("\n"),
      /no verified live channel in this workspace/);
  });

test("an unreachable receiver is a refusal, not a crash, whatever the adapter does", async t => {
  for (const refresh of [async () => { throw new Error("socket /secret/path refused"); },
    async () => undefined]) {
    const { adapters, lines } = await report(t, adapterThat(refresh));
    assert.equal(adapters[0].nativeDelivery.sessions[0].runtime, "degraded");
    assert.equal(adapters[0].nativeDelivery.sessions[0].delivery.reasonCode, "handshake_failed");
    assert.equal(lines.join("\n").includes("secret"), false);
  }
});

test("a verified receiver stays active and names a service that moved under its binding",
  async t => {
    const { adapters, lines } = await report(t, adapterThat(async () => ({ supported: true,
      clientVersion: "0.154.0", protocolContract: "codex-app-server-thread-queue-v1",
      modes: ["livePush", "idleWake", "busyQueue"], opaqueEndpointRef: "codex_endpoint_ref",
      leaseUntil: LEASE, reasonCode: null })));
    assert.equal(adapters[0].nativeDelivery.sessions[0].runtime, "active");
    assert.equal(adapters[0].nativeDelivery.runtime, "active");
    // The binding records the version admitted when it was published; the
    // receiver answers with what is serving now. A difference the contract
    // still admits is information, not a refusal - and saying it is how the
    // two records stop being invisible to the person reading this.
    assert.match(lines[0],
      /local transport active; receiver verified, now serving 0\.154\.0 where this binding recorded 0\.153\.4/);
  });

test("an adapter that cannot re-verify keeps the lease answer rather than being refused",
  async t => {
    // Every adapter but Codex is in this position today. Reporting "degraded"
    // because nothing could be asked would be a different false report.
    const { adapters, lines } = await report(t, null);
    assert.equal(adapters[0].nativeDelivery.sessions[0].delivery, null);
    assert.equal(adapters[0].nativeDelivery.sessions[0].runtime, "active");
    assert.equal(adapters[0].nativeDelivery.runtime, "active");
    assert.doesNotMatch(lines[0], /receiver verified|no live delivery/);
  });

// A lease lapses two minutes after the last turn, and nothing renews it while a
// session sits idle. The router does not read that as a refusal: it asks the
// receiver again and refreshes the lease before it offers. Doctor used to stop
// at the lapsed lease and report "degraded", "channel unreachable" and "start a
// new client session" about sessions that answered a live question in seconds.
const LAPSED = "2026-09-02T11:59:00.000Z";

test("a lapsed lease is re-verified as the router does, and a verified receiver reads idle",
  async t => {
    let asked = 0;
    const { adapters, lines } = await report(t, adapterThat(async () => { asked += 1;
      return { supported: true, clientVersion: BOUND, protocolContract: "x", modes: ["livePush"],
        opaqueEndpointRef: "codex_endpoint_ref", leaseUntil: LEASE, reasonCode: null }; }),
    { leaseUntil: LAPSED, runtime: "degraded" });
    assert.equal(asked, 1);
    const [session] = adapters[0].nativeDelivery.sessions;
    assert.equal(session.runtime, "idle");
    assert.equal(session.delivery.deliverable, true);
    assert.match(lines[0],
      /: idle, lease lapsed; receiver verified; the next send refreshes it; /);
    // The binding pass read the lapsed lease as unreachable. A receiver that
    // answered is a live channel, and the adapter line and advice follow it.
    assert.equal(adapters[0].nativeDelivery.runtime, "active");
    assert.equal(describeNative(adapters[0].nativeDelivery),
      "available; enabled (actionable); local transport active");
    assert.doesNotMatch(nativeRemediation(adapters[0]).join("\n"), /start a new client session/);
  });

test("a lapsed lease whose receiver refuses is degraded and says why", async t => {
  const { adapters, lines } = await report(t, adapterThat(async () => ({ supported: false,
    clientVersion: null, protocolContract: "x", modes: [], opaqueEndpointRef: null,
    leaseUntil: null, reasonCode: "handshake_timeout" })), { leaseUntil: LAPSED, runtime: "degraded" });
  assert.equal(adapters[0].nativeDelivery.sessions[0].runtime, "degraded");
  assert.equal(adapters[0].nativeDelivery.runtime, "degraded");
  assert.match(lines[0], /: degraded; no live delivery: the session handshake timed out/);
});

test("a lapsed lease on an adapter that cannot re-verify stays degraded", async t => {
  // The router refreshes only through the adapter's own re-verification, so
  // without one the next send falls back to durable, and so must the report.
  const { adapters } = await report(t, null, { leaseUntil: LAPSED, runtime: "degraded" });
  assert.equal(adapters[0].nativeDelivery.sessions[0].delivery, null);
  assert.equal(adapters[0].nativeDelivery.sessions[0].runtime, "degraded");
  assert.equal(adapters[0].nativeDelivery.runtime, "degraded");
});

// A client that exits without a session end leaves its session open and
// offline, and a message waiting for it keeps it listed for weeks. The router
// offers such a session nothing: the message waits for it to return. Doctor
// asked its long-gone receiver anyway and reported a failed handshake with
// advice to check the integration, beside a last attempt that had succeeded.
test("a session whose client exited is offline and is not re-verified",
  async t => {
    let asked = 0;
    const { adapters, lines } = await report(t, adapterThat(async () => { asked += 1;
      return { supported: false, reasonCode: "handshake_failed" }; }),
    { leaseUntil: LAPSED, runtime: "waiting", presence: "offline" });
    assert.equal(asked, 0);
    const [session] = adapters[0].nativeDelivery.sessions;
    assert.equal(session.runtime, "offline");
    assert.equal(session.delivery, null);
    assert.match(lines[0], new RegExp(": offline: its client is no longer running, so ACC attempts "
      + "no live push; messages wait until the session returns; "));
    assert.doesNotMatch(lines[0], /handshake failed|check the client's integration/);
    // Status reports no binding for an offline session, so the binding pass
    // found no live channel here, and the session pass leaves that answer.
    assert.equal(adapters[0].nativeDelivery.runtime, "waiting");
    assert.equal(describeNative(adapters[0].nativeDelivery),
      "available; enabled (actionable); no live channel bound in this workspace");
  });

test("a session that runs embedded names the cause and what to do about it", () => {
  const [line] = nativeSessionLines([{ displayName: "Codex CLI", nativeDelivery: { sessions: [{
    participantId: "codex-x", sessionId: "session_x", runtime: "unbound", delivery: null,
    lastAttempt: { at: NOW, event: "beforeTurn", state: "degraded",
      reasonCode: "client_session_embedded" } }] } }]);
  assert.match(line, /last attempt .*: the client runs this session on its own embedded service/);
  assert.match(line, /start a new client session in a terminal while its local delivery service runs/);
  assert.match(line, /the Codex app runs every chat embedded/);
});

test("doctor names the launch option that kept a session embedded, and the fix", () => {
  const [line] = nativeSessionLines([{ displayName: "Codex CLI", nativeDelivery: { sessions: [{
    participantId: "codex-x", sessionId: "session_x", runtime: "unbound", delivery: null,
    lastAttempt: { at: NOW, event: "beforeTurn", state: "degraded",
      reasonCode: "client_session_embedded", launchOption: "--profile" } }] } }]);
  assert.match(line, /last attempt .*: the client was started with --profile, which runs this session on its own embedded service/);
  assert.match(line, /start a new client session without --profile/);
  assert.doesNotMatch(line, /while its local delivery service runs/);
});

test("doctor sends the operator to Codex, not acc install, when Codex starts its service at launch",
  () => {
    const absent = startsOnLaunch => ({ ...entry("waiting"),
      deliveryDecision: { completeSetup: true },
      nativeDelivery: { ...entry("waiting").nativeDelivery, eligibility: "degraded",
        reasonCode: "native_endpoint_unavailable" },
      nativeServiceSetup: { state: "needed", reasonCode: "native_endpoint_unavailable",
        ...(startsOnLaunch ? { startsOnLaunch: true } : {}) } });
    const launched = nativeRemediation(absent(true)).join("\n");
    assert.doesNotMatch(launched, /acc install/);
    assert.match(launched, /Codex CLI: its local delivery service starts with the next Codex CLI session/);
    assert.match(nativeRemediation(absent(false)).join("\n"),
      /acc install --adapter codex {2}# prepare the missing supported local service/);
  });

test("a session in another product the adapter serves is named by that product", () => {
  const [line] = nativeSessionLines([{ displayName: "Antigravity CLI", nativeDelivery: { sessions: [{
    participantId: "antigravity-x", sessionId: "session_x", displayName: "Antigravity", runtime: "active",
    delivery: null, lastAttempt: null }] } }]);
  assert.match(line, /^ {2}Antigravity session antigravity-x \(session_x\): local transport active/);
});
