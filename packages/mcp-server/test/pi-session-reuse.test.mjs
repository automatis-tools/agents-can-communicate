import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { createCoordinationService } from "@agents-can-communicate/core";
import { openFilesystemStore } from "@agents-can-communicate/storage-filesystem";
import { PROTOCOL_VERSION, serve } from "../src/server.mjs";
import { createFakeClock, createFakeIds } from "../../../tests/helpers/memory-store.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

async function call(context, name = "acc_status", args = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks = [];
  output.on("data", chunk => chunks.push(chunk));
  const running = serve({ input, output, log() {}, context });
  input.end(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
    name, arguments: args, _meta: {
      "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
      "io.modelcontextprotocol/clientCapabilities": {},
    },
  } })}\n`);
  await running;
  return JSON.parse(Buffer.concat(chunks).toString("utf8").trim());
}

async function runtime(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "acc-pi-mcp-reuse-"));
  t.after(() => removeFixture(dir));
  return dir;
}

const owner = { participantId: "pi-session-123456789", workspaceId: "workspace_pi",
  sessionId: "session_pi_native", generation: "generation_pi_native", ownerToken: "launch-one" };

function piContext(t, runtimeDir, resolveNativeOwner) {
  const heartbeat = t.mock.fn(async input => ({ ...owner, ...input, state: "open" }));
  const open = t.mock.fn(async () => { throw new Error("must not create a generic session"); });
  const locate = t.mock.fn(async () => { throw new Error("must not look up a name-keyed session"); });
  return { heartbeat, open, locate,
    context: { participantId: owner.participantId, workspaceId: owner.workspaceId,
      runtimeDir, descriptor: {}, resolveNativeOwner,
      service: { heartbeatSession: heartbeat, openSession: open, locateSession: locate,
        collectStatus: async () => ({ participants: [owner.participantId] }) } } };
}

test("adapter-owned MCP calls heartbeat only the generation returned by the ownership verifier", async t => {
  const verified = t.mock.fn(async () => owner);
  const f = piContext(t, await runtime(t), verified);
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await call(f.context);
    assert.deepEqual(response.result.structuredContent.participants, [owner.participantId]);
  }
  assert.equal(verified.mock.callCount(), 2, "the next connection must verify ownership again");
  assert.equal(f.open.mock.callCount(), 0);
  assert.equal(f.locate.mock.callCount(), 0);
  assert.deepEqual(f.heartbeat.mock.calls[0].arguments[0], {
    sessionId: owner.sessionId, generation: owner.generation, workspaceId: owner.workspaceId, ownerToken: owner.ownerToken,
  });
});

test("adapter-owned MCP calls fail closed without an exact workspace and participant match", async t => {
  const runtimeDir = await runtime(t);
  for (const result of [null, { ...owner, workspaceId: "workspace_other" },
    { ...owner, participantId: "other" }]) {
    const f = piContext(t, runtimeDir, async () => result);
    const response = await call(f.context);
    assert.equal(response.result.isError, true);
    assert.match(response.result.content[0].text, /ownership could not be verified/);
    assert.equal(f.heartbeat.mock.callCount(), 0);
    assert.equal(f.open.mock.callCount(), 0);
    assert.equal(f.locate.mock.callCount(), 0);
  }
});

for (const [name, method, getArgs] of [
  ["acc_finish", "finishSession", () => ({ goal: "finished", clientMessageId: "client_finish" })],
  ["acc_release", "releaseClaim", claim => ({ claimId: claim.claimId })],
  ["acc_inbox", "readInbox", (_claim, message) => ({ messageId: message.messageId })],
  ["acc_ack", "acknowledgeMessage", (_claim, message) => ({ messageId: message.messageId })],
]) {
  test(`${name} rechecks the launch inside the transaction after handoff`, async t => {
    const root = await runtime(t);
    const clock = createFakeClock("2026-10-01T00:00:00.000Z");
    const ids = createFakeIds();
    const { workspaceId } = owner;
    const store = await openFilesystemStore({ root, workspaceId, clock, ids });
    const service = createCoordinationService({ store, clock, ids });
    const native = await service.openSession({ ...owner, displayName: "Pi", harness: "pi", heartbeatCadenceMs: 60_000 });
    const peer = await service.openSession({ workspaceId, participantId: "peer", displayName: "Peer",
      harness: "mcp", heartbeatCadenceMs: 60_000 });
    const claim = await service.acquireClaim({ ...owner, resource: "file:response.md", reason: "write response" });
    const note = await service.sendMessage({ sessionId: peer.sessionId, generation: peer.generation,
      kind: "note", obligation: "none", toParticipantIds: [native.participantId], subject: "still queued",
      body: "hello Pi", clientMessageId: "client_peer_note" });

    const entered = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const paused = createCoordinationService({ clock, ids, store: { ...store,
      async transaction(operation, options) {
        entered.resolve();
        await resume.promise;
        return store.transaction(operation, options);
      },
    } });
    const context = { runtimeDir: root, participantId: native.participantId, workspaceId, descriptor: {},
      service: { ...service, [method]: paused[method] }, resolveNativeOwner: async () => owner };
    const pending = call(context, name, getArgs(claim, note));
    try {
      await Promise.race([entered.promise, pending.then(response => assert.fail(JSON.stringify(response)))]);
      const continued = await service.resumeSession({ ...owner, ownerToken: "launch-two" });
      assert.equal(continued.sessionId, native.sessionId);
      assert.equal(continued.generation, native.generation);
      assert.equal(continued.participantId, native.participantId);
    } finally {
      resume.resolve();
    }
    const stale = (await pending).result;
    assert.equal(stale.isError, true);
    assert.match(stale.content[0].text, /launch no longer owns/);
    const snapshot = await store.snapshot(workspaceId);
    assert.equal(snapshot.sessions.find(item => item.sessionId === native.sessionId).state, "open");
    assert.ok(snapshot.claims.some(item => item.claimId === claim.claimId));
    assert.equal(snapshot.receipts.find(item => item.messageId === note.messageId).state, "queued");

    const resumed = { ...context, service, resolveNativeOwner: async () => ({ ...owner, ownerToken: "launch-two" }) };
    const inbox = (await call(resumed, "acc_inbox", { messageId: note.messageId })).result;
    assert.equal(inbox.structuredContent[0].message.messageId, note.messageId);
    if (name === "acc_finish") {
      const args = getArgs(claim, note);
      const finish = (await call(resumed, name, args)).result;
      assert.ok(finish.structuredContent.message.messageId);
      const retry = (await call(resumed, name, args)).result;
      assert.deepEqual(retry.structuredContent, finish.structuredContent);
    }
  });
}
