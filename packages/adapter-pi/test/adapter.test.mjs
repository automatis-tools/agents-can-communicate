import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { createServer, request } from "node:http";
import { chmod, mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createPiAdapter } from "../src/adapter.mjs";
import { writePrivateEndpoint } from "../src/endpoint-store.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

const adapter = createPiAdapter();

// On Windows every read of a private record starts PowerShell to check who may
// open it, and a loaded machine needs seconds for that. A timeout reads as "no
// session", so these tests ask for an answer, not for speed.
const PATIENT_MS = 30_000;

test("Pi registers as a guarded live participant with wake-only delivery", () => {
  assert.equal(adapter.id, "pi");
  assert.equal(adapter.client.command, "pi");
  const { lifecycle, context, guards, delivery } = adapter.capabilities;
  assert.deepEqual([lifecycle.sessionStart, lifecycle.sessionEnd, context.beforeTurnInjection,
    guards.beforeWrite, guards.beforeShell, delivery.nextTurn, delivery.livePush], Array(7).fill(true));
  assert.equal(delivery.replyRoute, false);
  assert.equal(adapter.nativeDelivery.offerKind, "wake");
  assert.equal(adapter.nativeDelivery.minimum, "1.8.0");
  assert.equal(adapter.participantForSession({ sessionId: "pi-session-123456" }), "pi-pi-session-123456");
  assert.equal(adapter.participantForSession({ sessionId: "" }), null);
});

async function liveSession(t, sessionId) {
  const root = await mkdtemp(path.join(os.tmpdir(), "acc-pi-live-"));
  const home = path.join(root, "home");
  const runtimeDir = path.join(root, "runtime");
  const endpointDir = path.join(home, ".pi", "agent", "acc-wake");
  await mkdir(path.dirname(endpointDir), { recursive: true, mode: 0o700 });
  await mkdir(runtimeDir, { recursive: true, mode: 0o700 });
  t.after(() => removeFixture(root));
  const wakes = [];
  const server = createServer((request, response) => {
    if (request.url === "/health") {
      response.writeHead(200).end(JSON.stringify({ version: 1, sessionId, pid: process.pid }));
      return;
    }
    wakes.push(request.url);
    response.writeHead(202).end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await writePrivateEndpoint(path.join(endpointDir,
    `${process.pid}-${randomBytes(16).toString("hex")}_${sessionId}.json`), { version: 1, sessionId,
    pid: process.pid, cwd: path.resolve(root), url: `http://127.0.0.1:${server.address().port}/wake`,
    token: randomBytes(32).toString("hex") });
  const binding = await adapter.bindNativeSession({ event: { sessionId, cwd: path.resolve(root) },
    clientPid: process.pid, clientVersion: "1.8.0", runtimeDir, env: { HOME: home },
    context: { home }, timeoutMs: PATIENT_MS });
  assert.equal(binding.supported, true, JSON.stringify(binding));
  return { binding, runtimeDir, wakes, server };
}

// What node:http reports when the process may not open the connection.
const refusing = code => () => {
  const request = new EventEmitter();
  request.end = () => queueMicrotask(() => request.emit("error",
    Object.assign(new Error(`connect ${code}`), { code })));
  request.destroy = () => {};
  return request;
};

test("a sender whose sandbox blocks the connection learns that it lacks permission", async t => {
  const { binding, runtimeDir, wakes } = await liveSession(t, "pi-session-sandbox-123456");
  const offer = send => adapter.offerMessage({ binding, message: { messageId: "message_sandbox" },
    runtimeDir, timeoutMs: PATIENT_MS, send });
  for (const code of ["EPERM", "EACCES"]) {
    const denied = await offer(refusing(code));
    assert.deepEqual([denied.accepted, denied.safeErrorCode], [false, "transport_permission_denied"]);
    const refusedWake = await offer((options, answer) => (options.path === "/wake"
      ? refusing(code) : request)(options, answer));
    assert.deepEqual([refusedWake.accepted, refusedWake.safeErrorCode],
      [false, "transport_permission_denied"], "the wake itself can be refused after a health check");
    const lease = await adapter.refreshNativeSession({ binding, runtimeDir, send: refusing(code) });
    assert.deepEqual([lease.supported, lease.reasonCode], [false, "transport_permission_denied"]);
  }
  assert.deepEqual(wakes, [], "a refused sender wakes nobody");
  assert.equal((await offer()).accepted, true, "the same message wakes the session after approval");
  assert.equal(wakes.length, 1);
});

test("a Pi session that has gone is unavailable, not a permission problem", async t => {
  const { binding, runtimeDir, server } = await liveSession(t, "pi-session-gone-123456");
  await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  const gone = await adapter.offerMessage({ binding, message: { messageId: "message_gone" },
    runtimeDir, timeoutMs: PATIENT_MS });
  assert.deepEqual([gone.accepted, gone.safeErrorCode], [false, "recipient_unavailable"]);
  assert.equal((await adapter.refreshNativeSession({ binding, runtimeDir })).reasonCode, "handshake_failed");
});

test("Pi native binding requires matching session, cwd, pid and authenticated loopback identity", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "acc-pi-native-"));
  const home = path.join(root, "home");
  const runtimeDir = path.join(root, "runtime");
  const endpointDir = path.join(home, ".pi", "agent", "acc-wake");
  await mkdir(path.dirname(endpointDir), { recursive: true, mode: 0o700 });
  await mkdir(runtimeDir, { recursive: true, mode: 0o700 });
  await chmod(runtimeDir, 0o700).catch(() => {});
  t.after(() => removeFixture(root));

  const sessionId = "pi-session-native-123456";
  const cwd = path.resolve(root);
  const token = randomBytes(32).toString("hex");
  const server = createServer((request, response) => {
    if (request.url === "/health") {
      if (request.headers.authorization !== `Bearer ${token}`) { response.writeHead(401).end(); return; }
      response.writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ version: 1, sessionId, pid: process.pid }));
      return;
    }
    response.writeHead(202).end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const address = server.address();
  const record = { version: 1, sessionId, pid: process.pid, cwd,
    url: `http://127.0.0.1:${address.port}/wake`, token };
  const file = path.join(endpointDir, `${process.pid}-${randomBytes(16).toString("hex")}_${sessionId}.json`);
  await writePrivateEndpoint(file, record);
  const bind = event => adapter.bindNativeSession({ event: { sessionId, cwd, ...event },
    clientPid: process.pid, clientVersion: "1.8.0", runtimeDir, env: { HOME: home },
    context: { home }, timeoutMs: PATIENT_MS });
  assert.equal((await bind({ sessionId: "another-session" })).supported, false);
  assert.equal((await bind({ cwd: path.join(root, "elsewhere") })).supported, false);
  assert.equal((await adapter.bindNativeSession({ event: { sessionId, cwd }, clientPid: process.pid + 1,
    clientVersion: "1.8.0", runtimeDir, env: { HOME: home }, context: { home }, timeoutMs: PATIENT_MS })).supported, false);
  await writeFile(file, `${JSON.stringify({ ...record, token: `${token}bad` })}\n`);
  assert.equal((await bind({})).supported, false, "the wake token must authenticate its session");
  await writeFile(file, `${JSON.stringify(record)}\n`);
  await chmod(file, 0o600).catch(() => {});
  const accepted = await bind({});
  assert.equal(accepted.supported, true, JSON.stringify(accepted));
  const bound = await readFile(path.join(runtimeDir, "pi-native-endpoints", `${accepted.opaqueEndpointRef}.json`), "utf8");
  assert.equal(bound.includes(token), false, "the runtime reference must never persist the bearer token");
  assert.equal((await adapter.discoverNativeSessions({ env: { HOME: home }, context: { home },
    timeoutMs: PATIENT_MS })).length, 1);

  const offered = await adapter.offerMessage({ binding: accepted,
    message: { messageId: "message_pi_test" }, runtimeDir });
  assert.equal(offered.accepted, true);
  assert.equal((await adapter.offerMessage({ binding: accepted, message: { messageId: "bad id" }, runtimeDir })).accepted, false);
  await adapter.retireNativeSession({ binding: accepted, runtimeDir });
  assert.equal((await adapter.discoverNativeSessions({ env: { HOME: home }, context: { home },
    timeoutMs: PATIENT_MS })).length, 1,
    "retiring an ACC binding does not shut down the Pi session's endpoint");
});

test("Pi discovery rejects an endpoint with a non-loopback URL and keeps offline sessions durable", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "acc-pi-offline-"));
  const home = path.join(root, "home");
  const endpointDir = path.join(home, ".pi", "agent", "acc-wake");
  await mkdir(path.dirname(endpointDir), { recursive: true, mode: 0o700 });
  t.after(() => removeFixture(root));
  const sessionId = "pi-session-offline-123456";
  const record = { version: 1, sessionId, pid: process.pid, cwd: path.resolve(root),
    url: "http://example.com:1234/wake", token: randomBytes(32).toString("hex") };
  const file = path.join(endpointDir, `${process.pid}-${randomBytes(16).toString("hex")}_${sessionId}.json`);
  await writePrivateEndpoint(file, record);
  assert.deepEqual(await adapter.discoverNativeSessions({ env: { HOME: home }, context: { home },
    timeoutMs: PATIENT_MS }), []);
  assert.equal((await adapter.offerMessage({ binding: { opaqueEndpointRef: "pi_00000000000000000000000000000000" },
    message: { messageId: "message_offline" }, runtimeDir: path.join(root, "runtime") })).accepted, false);
});
