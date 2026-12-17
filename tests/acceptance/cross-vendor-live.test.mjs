import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { connectMcp, PROTOCOL_META } from "../helpers/mcp-client.mjs";
import { createPackedAcc } from "../helpers/packed-acc.mjs";

const META = PROTOCOL_META("2026-07-28");
const CAPTURE_VERSIONS = Object.freeze({ claude: "2.1.252", codex: "0.152.0" });
const ADAPTER_IDS = Object.freeze(["claude_code", "codex", "gemini_cli", "grok", "kimi"]);

const operationIds = result => result.operations.map(operation => operation.adapterId);
const readJson = file => readFile(file, "utf8").then(JSON.parse);
// Scripted transport lifecycle with explicit fixture credentials; real-client
// automatic ownership is not established by this test.
const ownerEnv = (packed, peer) => packed.ownerEnv(peer.harnessSessionId);

async function exchange(packed, { from, to, subject, body, answer, key }) {
  const traceStart = packed.commandTrace.length;
  const fromAcc = async args => packed.acc(args, await ownerEnv(packed, from));
  const toAcc = async args => packed.acc(args, await ownerEnv(packed, to));
  const sent = await fromAcc(["message", "--session", from.session.sessionId,
    "--to", to.participantId, "--type", "question", "--subject", subject,
    "--body", body, "--client-message-id", `${key}-question`]);
  const question = sent.message;
  assert.equal(question.threadId, question.messageId);
  assert.deepEqual(sent.delivery.map(item => item.outcome), ["queued"]);
  assert.equal((await packed.receipt(from.session.sessionId, question.messageId,
    to.participantId)).state, "queued");

  // No live channel carried this, so the send left it queued. The next turn is
  // where the durable path delivers it: both capture versions read a next-turn
  // capture of their own, which is what a person on these clients actually has.
  const projected = await packed.beforeTurn(to);
  assert.equal(projected.stdout.includes(body), true,
    "the captured next-turn path did not deliver the body");
  assert.equal((await packed.receipt(from.session.sessionId, question.messageId,
    to.participantId)).state, "offered");

  const inbox = await toAcc(["inbox", "--session", to.session.sessionId,
    "--message", question.messageId]);
  assert.equal(inbox[0].message.messageId, question.messageId);
  assert.equal(inbox[0].message.body, body);
  assert.equal((await packed.receipt(from.session.sessionId, question.messageId,
    to.participantId)).state, "retrieved");

  const replied = await toAcc(["reply", "--session", to.session.sessionId,
    "--message", question.messageId, "--body", answer,
    "--client-message-id", `${key}-answer`]);
  const response = replied.message;
  assert.equal(response.kind, "answer");
  assert.equal(response.threadId, question.threadId);
  assert.equal(response.inReplyTo, question.messageId);
  assert.equal((await packed.receipt(from.session.sessionId, question.messageId,
    to.participantId)).state, "acknowledged");

  const answerProjection = await packed.beforeTurn(from);
  assert.equal(answerProjection.stdout.includes(answer), true,
    "the answer did not reach the asker's next turn");
  const answerInbox = await fromAcc(["inbox", "--session", from.session.sessionId,
    "--message", response.messageId]);
  assert.equal(answerInbox[0].message.messageId, response.messageId);
  await fromAcc(["ack", "--session", from.session.sessionId,
    "--message", response.messageId]);
  assert.equal((await packed.receipt(to.session.sessionId, response.messageId,
    from.participantId)).state, "acknowledged");

  const sentAgain = await fromAcc(["message", "--session", from.session.sessionId,
    "--to", to.participantId, "--type", "question", "--subject", subject,
    "--body", body, "--client-message-id", `${key}-question`]);
  const replyAgain = await toAcc(["reply", "--session", to.session.sessionId,
    "--message", question.messageId, "--body", answer,
    "--client-message-id", `${key}-answer`]);
  assert.equal(sentAgain.message.messageId, question.messageId);
  assert.equal(replyAgain.message.messageId, response.messageId);
  const trace = packed.commandTrace.slice(traceStart);
  const carries = value => trace.filter(args => args.includes(value));
  assert.deepEqual(carries(body).map(args => args[0]), ["message", "message"],
    "the responder command copied the peer's question body");
  assert.deepEqual(carries(answer).map(args => args[0]), ["reply", "reply"],
    "the original sender copied the peer's answer body");
  for (const args of carries(body)) {
    assert.equal(args[args.indexOf("--session") + 1], from.session.sessionId);
  }
  for (const args of carries(answer)) {
    assert.equal(args[args.indexOf("--session") + 1], to.session.sessionId);
  }
  return { question, answer: response };
}

test("packed release completes scripted cross-vendor fallback with explicit owners", {
  // A bound for a hang, not a speed test: the flow took 19 s on ubuntu-latest,
  // 37 s on macos-latest and 85 s on windows-latest, where each of its many
  // processes costs more. A loaded Mac took more than two minutes (2026-12-16).
  timeout: 300_000,
}, async t => {
  const packed = await createPackedAcc(t);
  const expectedVersion = (await readJson(path.join(packed.repo, "package.json"))).version;
  assert.equal(packed.manifest.version, expectedVersion);
  assert.equal((await packed.acc(["version"])).version, expectedVersion);
  await packed.setClientVersions(CAPTURE_VERSIONS);

  const claude = { adapterId: "claude_code", participantId: "claude_peer",
    harnessSessionId: "claude-old" };
  const codex = { adapterId: "codex", participantId: "codex_peer",
    harnessSessionId: "codex-old" };
  claude.session = await packed.start(claude);
  codex.session = await packed.start(codex);
  assert.notEqual(claude.session, undefined);
  assert.notEqual(codex.session, undefined);

  await exchange(packed, { from: claude, to: codex, key: "claude-to-codex",
    subject: "Which package owns delivery?", body: "Name the delivery package.",
    answer: "The delivery-router package owns it." });
  await exchange(packed, { from: codex, to: claude, key: "codex-to-claude",
    subject: "What is the fallback?", body: "Name the durable fallback.",
    answer: "The addressed ACC inbox is the fallback." });

  const claudeBinding = await packed.findBinding(claude.harnessSessionId);
  const codexBinding = await packed.findBinding(codex.harnessSessionId);
  await packed.publishBinding({ sessionId: claudeBinding.accSessionId,
    generation: claudeBinding.generation, adapterId: claude.adapterId,
    clientVersion: CAPTURE_VERSIONS.claude });
  await packed.publishBinding({ sessionId: codexBinding.accSessionId,
    generation: codexBinding.generation, adapterId: codex.adapterId,
    clientVersion: CAPTURE_VERSIONS.codex });
  assert.equal((await packed.acc(["status"])).deliveryBindings.length, 2);

  await packed.acc(["finish", "--session", claude.session.sessionId,
    "--goal", "restart Claude", "--status", "complete"], await ownerEnv(packed, claude));
  await packed.acc(["finish", "--session", codex.session.sessionId,
    "--goal", "restart Codex", "--status", "complete"], await ownerEnv(packed, codex));
  assert.notEqual(await packed.findBinding(claude.harnessSessionId), null,
    "the test did not retain a stale binding to challenge owner resolution");

  await packed.setClientVersions({ claude: "99.0.0", codex: "99.0.0" });
  const restartedClaude = { ...claude, harnessSessionId: "claude-new" };
  const restartedCodex = { ...codex, harnessSessionId: "codex-new" };
  restartedClaude.session = await packed.start(restartedClaude);
  restartedCodex.session = await packed.start(restartedCodex);
  const newClaudeBinding = await packed.findBinding(restartedClaude.harnessSessionId);
  const newCodexBinding = await packed.findBinding(restartedCodex.harnessSessionId);
  assert.notEqual(newClaudeBinding.generation, claudeBinding.generation);
  assert.notEqual(newCodexBinding.generation, codexBinding.generation);
  assert.deepEqual((await packed.acc(["status"])).deliveryBindings, [],
    "closed generations kept their stale delivery endpoints reachable");
  assert.notEqual(await packed.accError(["work", "--session", claude.session.sessionId,
    "--summary", "stale owner"], await ownerEnv(packed, claude)), null);

  await packed.publishBinding({ sessionId: newCodexBinding.accSessionId,
    generation: newCodexBinding.generation, adapterId: "codex",
    clientVersion: "99.0.0" });
  const downgraded = await packed.acc(["message", "--session",
    restartedClaude.session.sessionId, "--to", restartedCodex.participantId,
    "--type", "question", "--subject", "No recorded consent",
    "--body", "Can you still recover this?", "--client-message-id", "no-recorded-consent"],
  await ownerEnv(packed, restartedClaude));
  // Synthetic bindings describe a reachable generation but cannot manufacture
  // the receiver's installation-record consent. Codex therefore declines the
  // native offer, while the addressed durable inbox remains recoverable.
  assert.equal(downgraded.delivery[0].outcome, "queued");
  assert.equal(downgraded.delivery[0].errorCode, "delivery_disabled");
  assert.equal((await packed.receipt(restartedClaude.session.sessionId,
    downgraded.message.messageId, restartedCodex.participantId)).state, "queued");
  // The native offer stayed refused above; the durable next-turn path is a
  // different question and still carries the body to the recipient.
  assert.equal((await packed.beforeTurn(restartedCodex)).stdout
    .includes("Can you still recover this?"), true);
  const recovered = await packed.acc(["inbox", "--session",
    restartedCodex.session.sessionId, "--message", downgraded.message.messageId],
  await ownerEnv(packed, restartedCodex));
  assert.equal(recovered[0].message.messageId, downgraded.message.messageId);
  assert.equal((await packed.receipt(restartedClaude.session.sessionId,
    downgraded.message.messageId, restartedCodex.participantId)).state, "retrieved");

  const mcp = connectMcp({ binary: packed.mcpBin, cwd: packed.project,
    dataHome: packed.dataHome, participant: "packed_observer",
    env: { ACC_MCP_WORKSPACE: packed.project } });
  t.after(() => mcp.close());
  const observed = await mcp.request("tools/call",
    { name: "acc_status", arguments: {}, _meta: META });
  assert.equal(observed.error, undefined, JSON.stringify(observed.error));
  await mcp.close();

  await mkdir(path.join(packed.clientHome, ".claude"), { recursive: true });
  await mkdir(path.join(packed.clientHome, ".codex"), { recursive: true });
  await writeFile(path.join(packed.clientHome, ".claude", "settings.json"),
    '{"foreign":true}\n');
  await writeFile(path.join(packed.clientHome, ".codex", "config.toml"),
    'foreign = "keep"\n');
  await mkdir(path.join(packed.clientHome, ".kimi-code"), { recursive: true });
  await writeFile(path.join(packed.clientHome, ".kimi-code", "config.toml"),
    'default_model = "k3"\n');
  const beforeInstall = await packed.snapshotClientFiles();
  // This gate measures all-client installation and exact restoration, not
  // cold-start latency. Match the process fixtures' probe budget: under load,
  // the default 3s deadline can classify these real subprocess shims as absent.
  const probeEnv = { ACC_PROBE_TIMEOUT_MS: "30000" };
  const installed = await packed.acc(["install", "--home", packed.clientHome], probeEnv);
  assert.deepEqual(installed.failed, []);
  assert.deepEqual(operationIds(installed), ADAPTER_IDS, JSON.stringify(installed.skipped));
  assert.equal(installed.operations.every(operation => operation.applied), true);
  assert.notDeepEqual(await packed.snapshotClientFiles(), beforeInstall,
    "install did not change the client-home topology");

  const manifests = [
    ".claude/plugins/marketplaces/acc-local/agents-can-communicate/.claude-plugin/plugin.json",
    ".agents/acc-local/plugins/agents-can-communicate/.codex-plugin/plugin.json",
    ".gemini/extensions/agents-can-communicate/gemini-extension.json",
    ".kimi-code/plugins/managed/agents-can-communicate/.kimi-plugin/plugin.json",
  ];
  for (const manifest of manifests) {
    assert.equal((await readJson(path.join(packed.clientHome, manifest))).version, expectedVersion,
      `${manifest} was not stamped from the installed package`);
  }

  const uninstalled = await packed.acc(["uninstall", "--home", packed.clientHome], probeEnv);
  assert.deepEqual(uninstalled.failed, []);
  assert.deepEqual(operationIds(uninstalled), ADAPTER_IDS);
  assert.equal(uninstalled.operations.every(operation => operation.applied), true);
  assert.equal(uninstalled.operations.some(operation =>
    (operation.removed?.length ?? 0) + (operation.changes?.length ?? 0) > 0), true,
  "first uninstall reported no removals");
  assert.deepEqual(await packed.snapshotClientFiles(), beforeInstall,
    "first uninstall did not restore the exact pre-install topology");

  // The first uninstall took this home's records with it, so a second one has
  // nothing of its own to take back: every client is skipped by name, and no
  // file changes (#253).
  const repeated = await packed.acc(["uninstall", "--home", packed.clientHome], probeEnv);
  assert.deepEqual(repeated.failed, []);
  assert.deepEqual(operationIds(repeated), []);
  assert.equal(ADAPTER_IDS.every(id => repeated.skipped.some(entry => entry.adapterId === id
    && /no install record in this ACC data home/.test(entry.reason))), true,
  `second uninstall did not name every client it left alone: ${JSON.stringify(repeated.skipped)}`);
  assert.deepEqual(await packed.snapshotClientFiles(), beforeInstall);
  assert.deepEqual(await readdir(packed.project), [],
    "packed ACC wrote runtime state into the user's project");
});
