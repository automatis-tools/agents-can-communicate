import assert from "node:assert/strict";
import test from "node:test";

import { relayServesConversation } from "../src/relays.mjs";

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
