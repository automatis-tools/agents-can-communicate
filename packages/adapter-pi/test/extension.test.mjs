import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { request } from "node:http";
import { connect } from "node:net";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { clearSessionBinding } from "@agents-can-communicate/adapter-sdk";
import { PROTOCOL_VERSION } from "@agents-can-communicate/mcp-server";
import { createPiAdapter, discoverNativeSessions } from "../src/adapter.mjs";
import { removeFixture, startedProcesses } from "../../../tests/helpers/fixture-cleanup.mjs";
import { slowAccProcesses } from "../../../tests/helpers/pi-session.mjs";

test("the Pi extension publishes a discoverable endpoint and removes it on shutdown", async t => {
  slowAccProcesses(t);
  const processesEnded = startedProcesses(t);
  // ESM reports the canonical module path (macOS maps /var to /private/var).
  const profile = await realpath(await mkdtemp(path.join(tmpdir(), "acc-pi-extension-")));
  const oldProfile = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = profile;
  const handlers = new Map();
  const prompts = [];
  t.after(async () => {
    if (oldProfile === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = oldProfile;
    try { await handlers.get("session_shutdown")?.(); }
    finally {
      // Pi does not wait for the hook that registers a session.
      await processesEnded();
      await removeFixture(profile);
    }
  });
  const sessionId = "pi-extension-test-session";
  const reloadId = "pi-extension-reload-session";
  const sessionFile = path.join(profile, "sessions", `${sessionId}.json`);
  const reloadFile = path.join(profile, "sessions", `${reloadId}.json`);
  await mkdir(path.dirname(sessionFile), { recursive: true });
  await writeFile(reloadFile, "session open before ACC installation");
  const dataHome = path.join(profile, "acc-data");
  const project = path.join(profile, "workspace");
  await mkdir(project);
  const install = await createPiAdapter().install({ home: profile, dataHome });
  assert.equal(install.ok, true);
  const { default: activate } = await import(pathToFileURL(path.join(install.changes[0], "index.ts")));
  const clientPid = process.pid;
  let mcp;
  activate({ on: (event, handler) => handlers.set(event, handler),
    registerMcpServer: (name, config) => { mcp = { name, ...config }; },
    sendUserMessage: (prompt, options) => prompts.push({ prompt, options }) });
  const start = (reason = "startup", file = sessionFile, id = sessionId) => handlers.get("session_start")({ reason }, { sessionManager: {
    getSessionId: () => id, getSessionFile: () => file, getCwd: () => project,
  } });
  await writeFile(sessionFile, "saved before ACC was installed");
  await start("resume");

  const { skillPaths } = await handlers.get("resources_discover")();
  assert.deepEqual(skillPaths, [path.join(install.changes[0], "skills", "acc")]);
  assert.match(await readFile(path.join(skillPaths[0], "SKILL.md"), "utf8"), /^name: acc$/m);
  assert.equal(mcp.name, "acc");
  assert.equal(mcp.command, process.execPath);
  assert.equal(path.basename(mcp.args[0]), "acc-mcp.mjs");
  assert.equal((await stat(mcp.args[0])).isFile(), true);
  assert.equal(mcp.cwd, project);
  assert.equal(mcp.env.ACC_MCP_PARTICIPANT, `pi-${sessionId}`);
  assert.equal(mcp.env.ACC_DATA_HOME, dataHome);
  const launch = JSON.parse(mcp.env.ACC_PI_LAUNCH);
  const file = path.join(profile, "acc-wake", launch.file);
  const endpoint = JSON.parse(await readFile(file, "utf8"));
  assert.notEqual(launch.credential, endpoint.token);
  const checkOwner = (supplied, overrides = {}) => createPiAdapter().authorizeMcpSession({
    launch: supplied, target: { cwd: project }, clientPid, dataHome, timeoutMs: 30_000, ...overrides,
  });
  assert.equal((await checkOwner(launch))?.event.sessionId, sessionId);
  assert.equal(await checkOwner({ ...launch, credential: "0".repeat(64) }), null);
  assert.equal(await checkOwner(launch, { dataHome: path.join(profile, "another-store") }), null);
  assert.equal(await checkOwner(launch, { clientPid: clientPid + 1 }), null);
  if (process.platform === "win32") {
    const equivalentWakeDir = path.dirname(file).replace(/Users/i, "users");
    const discovered = await createPiAdapter().authorizeMcpSession({ target: {
      sessionId, instance: launch.file, cwd: project, wakeDir: equivalentWakeDir,
    }, clientPid, dataHome, timeoutMs: 30_000 });
    assert.equal(discovered?.event.sessionId, sessionId,
      "equivalent Windows directory casing resolves to the verified owner");
  }
  // Silent connections over the cap give way to newer ones, so the health check
  // that comes after them is answered.
  const { port } = new URL(endpoint.url);
  // This wake has shown its token and is still sending its body meanwhile.
  const body = JSON.stringify({ messageId: "message_slow_wake" });
  const slow = request({ port, host: "127.0.0.1", path: "/wake", method: "POST", agent: false,
    headers: { authorization: `Bearer ${endpoint.token}`, "content-length": body.length, expect: "100-continue" } });
  const answered = new Promise((resolve, reject) => slow.once("response", resolve).once("error", reject));
  answered.catch(() => {});
  await new Promise(resolve => { slow.once("continue", resolve); slow.flushHeaders(); });
  const silent = Array.from({ length: 40 }, () => {
    const socket = connect(Number(port), "127.0.0.1");
    let answer = "";
    const connected = new Promise((resolve, reject) => socket.once("connect", resolve).once("error", reject));
    const closed = new Promise(resolve => socket.on("data", chunk => { answer += chunk; })
      .on("error", () => {}).on("close", () => resolve(answer)));
    return { connected, closed };
  });
  await Promise.all(silent.map(socket => socket.connected));
  // The server accepts them in its own order, so any of them can be the oldest.
  assert.equal(await Promise.race(silent.map(socket => socket.closed)), "",
    "the oldest connection over the cap is dropped, not left to time out");
  slow.end(body);
  assert.equal((await answered).statusCode, 202, "newer connections must not cut off an authenticated wake");
  assert.equal(prompts.splice(0).length, 1);
  const health = await fetch(new URL("/health", endpoint.url),
    { headers: { authorization: `Bearer ${endpoint.token}` } });
  assert.equal(health.status, 200, "silent connections must not crowd out a peer");
  assert.equal(health.headers.get("connection"), "close");
  await Promise.all(silent.map(socket => socket.closed));
  const discover = () => discoverNativeSessions({ timeoutMs: 30_000 });
  assert.deepEqual(await discover(), [{ sessionId, cwd: project, clientPid,
    instance: launch.file, wakeDir: path.dirname(file) }]);

  const mcpCall = async (name, args = {}, extra = {}) => {
    const child = promisify(execFile)(mcp.command, mcp.args, { cwd: mcp.cwd,
      env: { ...process.env, ...mcp.env, ACC_MCP_WORKSPACE: project, ACC_NO_UPDATE_CHECK: "1", ...extra } });
    child.child.stdin.end(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
      name, arguments: args, _meta: {
        "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    } })}\n`);
    return JSON.parse((await child).stdout).result;
  };
  // The credential is for the workspace it was issued in, not for whatever
  // workspace this checkout declares before the MCP child first connects.
  const declared = path.join(project, "acc.workspace.json");
  await writeFile(declared, JSON.stringify({ schemaVersion: 1, workspaceId: "workspace_another_room",
    displayName: "another room", roots: ["."], policy: { claimMode: "advisory", contextBudgetBytes: 6000 },
    requiredAdapters: [] }));
  const moved = await mcpCall("acc_status");
  assert.equal(moved.isError, true, "a moved workspace must refuse the launch");
  assert.match(moved.content[0].text, /ownership could not be verified/);
  await rm(declared);
  const status = await mcpCall("acc_status");
  assert.equal(status.isError, undefined, JSON.stringify(status.content));
  const piSession = status.structuredContent.participants.find(p => p.participantId === mcp.env.ACC_MCP_PARTICIPANT);
  assert.equal(piSession?.harness, "pi", "the launched MCP must own the native Pi generation");
  const wake = async token => fetch(endpoint.url, { method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ messageId: "message_extension_test" }),
  });
  assert.equal((await wake("wrong-token")).status, 401);
  assert.equal(prompts.length, 0);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await wake(endpoint.token);
    assert.equal(response.status, 202);
    await response.json();
  }
  assert.equal(prompts.length, 1);
  assert.match(prompts[0].prompt, /message_extension_test/);
  assert.equal(prompts[0].options.deliverAs, "followUp");

  async function send(subject) {
    const sent = await mcpCall("acc_message", { to: [`pi-${sessionId}`], subject,
      body: subject, kind: "question" }, { ACC_MCP_PARTICIPANT: "pi_test_peer", ACC_PI_LAUNCH: "" });
    assert.equal(sent.isError, undefined, JSON.stringify(sent.content));
    return sent.structuredContent.message.messageId;
  }
  async function readInbox(messageId, extra) {
    const result = await mcpCall("acc_inbox", { messageId }, extra);
    assert.equal(result.isError, undefined, JSON.stringify(result.content));
    assert.equal(result.structuredContent[0].message.messageId, messageId);
    const status = await mcpCall("acc_status");
    const resumedSession = status.structuredContent.participants.find(p => p.participantId === `pi-${sessionId}`);
    assert.equal(resumedSession?.sessionId, piSession.sessionId);
  }
  const afterLoss = await send("Wake record removed");
  const afterResume = await send("Wake unavailable on resume");
  await rm(file);
  await readInbox(afterLoss, { PI_CODING_AGENT_DIR: path.join(profile, "unused-override") });
  const denied = await mcpCall("acc_inbox", { messageId: afterResume }, {
    ACC_PI_LAUNCH: JSON.stringify({ ...launch, credential: "0".repeat(64) }),
  });
  assert.equal(denied.isError, true);

  await handlers.get("session_shutdown")();
  await assert.rejects(readFile(file), { code: "ENOENT" });
  await writeFile(sessionFile, "session history");
  const wakeDir = path.dirname(file);
  const backup = `${wakeDir}-saved`;
  await rename(wakeDir, backup);
  await writeFile(wakeDir, "A file prevents publishing a wake record.");
  await start("resume");
  const fallback = JSON.parse(mcp.env.ACC_PI_LAUNCH);
  assert.equal(mcp.env.ACC_MCP_PARTICIPANT, `pi-${sessionId}`);
  assert.notEqual(fallback.file, launch.file);
  assert.equal((await stat(wakeDir)).isFile(), true);
  assert.deepEqual(await discover(), []);
  await readInbox(afterResume);
  await handlers.get("session_shutdown")();
  await rm(wakeDir);
  await rename(backup, wakeDir);
  // Leave the previous launch's wake bytes behind, as an interrupted process would.
  await writeFile(file, JSON.stringify(endpoint), { mode: 0o600 });
  await start("resume");
  const resumed = JSON.parse(mcp.env.ACC_PI_LAUNCH);
  assert.notEqual(resumed.file, launch.file);
  const resumedFile = path.join(profile, "acc-wake", resumed.file);
  assert.equal(JSON.parse(await readFile(resumedFile)).sessionId, sessionId);
  await handlers.get("session_shutdown")();
  await assert.rejects(readFile(resumedFile), { code: "ENOENT" });
  const copiedSession = path.join(profile, "imports", `${sessionId}.json`);
  await mkdir(path.dirname(copiedSession), { recursive: true });
  await writeFile(copiedSession, "copied history");
  await start("resume", copiedSession);
  assert.match(mcp.env.ACC_MCP_PARTICIPANT, /^pi_inbox_/,
    "a copied session ID must not claim the existing durable inbox");
  assert.equal(mcp.env.ACC_PI_LAUNCH, "");
  const copiedInbox = await mcpCall("acc_inbox", { messageId: afterResume });
  assert.equal(copiedInbox.isError, true);
  assert.doesNotMatch(JSON.stringify(copiedInbox), new RegExp(afterResume));
  await handlers.get("session_shutdown")();

  const workspaces = path.join(dataHome, "acc", "workspaces");
  const [workspace] = (await readdir(workspaces)).filter(name => name !== "workspace_another_room");
  const clearNative = () => clearSessionBinding({ runtimeDir: path.join(workspaces, workspace),
    harnessSessionId: `native:pi:${sessionId}` });
  // The identity still names the original file, so losing only the native
  // binding must not cost the session its queued messages.
  const afterClear = await send("Native binding cleared");
  await clearNative();
  await start("resume");
  assert.equal(mcp.env.ACC_MCP_PARTICIPANT, `pi-${sessionId}`);
  const recovered = await mcpCall("acc_inbox", { messageId: afterClear });
  assert.equal(recovered.isError, undefined, JSON.stringify(recovered.content));
  assert.equal(recovered.structuredContent[0].message.messageId, afterClear);
  await handlers.get("session_shutdown")();

  // Simulate the older installation that had assigned this durable address
  // without saving a trustworthy session-file identity for it.
  const identityName = createHash("sha256").update(JSON.stringify([sessionId, workspace])).digest("hex");
  const identityFile = path.join(dataHome, "acc", "pi-session-identities", `${identityName}.json`);
  await rm(identityFile);
  await clearNative();
  await start("startup", copiedSession);
  assert.match(mcp.env.ACC_MCP_PARTICIPANT, /^pi_inbox_/);
  assert.equal(mcp.env.ACC_PI_LAUNCH, "");
  await assert.rejects(stat(identityFile), { code: "ENOENT" });
  await handlers.get("session_shutdown")();

  // Pi creates a project's session directory with the first saved entry, after
  // session_start. The first session in a project must enroll all the same.
  const firstId = "pi-extension-first-in-project";
  const firstFile = path.join(profile, "unsaved", "project-sessions", `${firstId}.json`);
  await start("startup", firstFile, firstId);
  assert.equal(mcp.env.ACC_MCP_PARTICIPANT, `pi-${firstId}`);
  await handlers.get("session_shutdown")();
  await mkdir(path.dirname(firstFile), { recursive: true });
  await writeFile(firstFile, "saved by the first prompt");
  await start("resume", firstFile, firstId);
  assert.equal(mcp.env.ACC_MCP_PARTICIPANT, `pi-${firstId}`, "saving the file does not change whose session it is");
  await handlers.get("session_shutdown")();

  await start("reload", reloadFile, reloadId);
  assert.equal(mcp.env.ACC_MCP_PARTICIPANT, `pi-${reloadId}`);
  const reloaded = JSON.parse(mcp.env.ACC_PI_LAUNCH);
  assert.equal(JSON.parse(await readFile(path.join(wakeDir, reloaded.file))).sessionId, reloadId);
  const reloadStatus = await mcpCall("acc_status");
  assert.equal(reloadStatus.isError, undefined, JSON.stringify(reloadStatus.content));
  assert.ok(reloadStatus.structuredContent.participants.some(peer => peer.participantId === `pi-${reloadId}`));
  await handlers.get("session_shutdown")();
});
