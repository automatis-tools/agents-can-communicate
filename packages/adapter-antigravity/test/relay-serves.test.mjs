import assert from "node:assert/strict";
import { chmod, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createRelay } from "../src/relay.mjs";
import { listRegistrations, removeRegistration, writeRegistration } from "../src/relay-endpoint.mjs";
import { relayServesConversation } from "../src/relay-start.mjs";

const runtimeDir = "C:\\acc\\workspaces\\w1";
const conversationId = "3ed65ea5-31f2-4ddf-b6c7-e3c85a9a3c29";
const relayArgv = ["C:\\Program Files\\nodejs\\node.exe",
  "C:\\acc\\runtime\\bin\\acc-antigravity-relay.mjs", "run"];
const reusedArgv = ["C:\\Program Files\\Git\\usr\\bin\\tail.exe", "-n", "1"];

function serves({ records, argvOf, alive = () => true, probe = async () => true }) {
  return relayServesConversation({ runtimeDir, conversationId, alive, argvOf, probe,
    list: async () => records });
}

test("a live pid serves the conversation only when its command names the relay", async () => {
  const records = [
    { conversationId, relayPid: 4836 },
    { conversationId, relayPid: 11736 },
    { conversationId: "other-conversation", relayPid: 50 },
  ];
  const argvOf = async pid => (pid === 11736 ? relayArgv : reusedArgv);

  assert.equal(await serves({ records, argvOf }), true);
  assert.equal(await serves({ records: [records[0]], argvOf }), false,
    "a reused pid is not a running relay");
  assert.equal(await serves({ records, argvOf: async () => relayArgv,
    alive: () => false }), false, "a dead relay pid does not serve");
});

test("a reused pid that belongs to another relay does not serve this conversation", async () => {
  const records = [{ conversationId, relayPid: 11736, socketPath: "\\\\.\\pipe\\acc-relay-" + "a".repeat(32),
    nonce: "ab".repeat(32) }];
  let probed = 0;
  const probe = async record => {
    probed += 1;
    assert.equal(record.socketPath, records[0].socketPath);
    return false;
  };

  assert.equal(await serves({ records, argvOf: async () => relayArgv, probe }), false);
  assert.equal(probed, 1, "the registered endpoint is asked even though the command names a relay");
});

test("a dead pid is not inspected, and an unreadable command line is not a relay", async () => {
  const records = [{ conversationId, relayPid: 4836 }];
  assert.equal(await serves({ records, alive: () => false,
    argvOf: async () => { throw new Error("dead pid"); } }), false);
  assert.equal(await serves({ records, argvOf: async () => { throw new Error("no process"); } }), false);
});

const asRelay = async () => relayArgv;

async function listeningRelay(t) {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "acc-relay-serves-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // No renewal while a test runs: the lease on disk is the one the test put there.
  const relay = createRelay({ runtimeDir: dir, conversationId, agyPid: process.pid, clientVersion: "1.2.7",
    renewMs: 86_400_000, isAlive: () => true, api: { sendMessage: async () => ({ ok: true }),
      conversationMetadata: async () => ({ ok: true }) } });
  t.after(() => relay.close("test"));
  const { socketPath } = await relay.listen();
  const [record] = await listRegistrations({ runtimeDir: dir });
  return { dir, socketPath, record };
}

test("a listening relay serves its conversation, and only its own registration", async t => {
  const { dir, record } = await listeningRelay(t);
  const ask = list => relayServesConversation({ runtimeDir: dir, conversationId, alive: () => true,
    argvOf: asRelay, ...list && { list: async () => list } });

  assert.equal(await ask(), true);
  assert.equal(await ask([{ ...record, nonce: "e".repeat(64) }]), false,
    "a relay that answers someone else's nonce is not this registration's relay");
});

test("a shell that may not connect calls a relay unverified only while its lease is current", {
  skip: process.platform === "win32" || process.getuid?.() === 0
    ? "file modes do not refuse a connection here" : false,
}, async t => {
  const { dir, socketPath, record } = await listeningRelay(t);
  await chmod(socketPath, 0o000);
  const lapsed = { ...record, leaseUntil: new Date(Date.now() - 1_000).toISOString() };
  const ask = listed => relayServesConversation({ runtimeDir: dir, conversationId, alive: () => true,
    argvOf: asRelay, list: async () => [listed] });

  assert.equal(await ask(record), "unverified");
  assert.equal(await ask(lapsed), "unverified", "a live relay renewed its lease after it was listed");
  await writeRegistration({ runtimeDir: dir, record: lapsed });
  assert.equal(await ask(record), false, "nothing renews the lease of a dead relay, whoever has its pid");
  await removeRegistration({ runtimeDir: dir, endpointId: record.endpointId });
  assert.equal(await ask(record), false, "a relay that closed meanwhile is not running");
});
