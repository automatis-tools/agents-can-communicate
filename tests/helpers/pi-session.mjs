import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { createPiAdapter } from "@agents-can-communicate/adapter-pi";
import { recordInstall } from "@agents-can-communicate/installer";
import { PROTOCOL_VERSION } from "@agents-can-communicate/mcp-server";

import { removeFixture } from "./fixture-cleanup.mjs";

const bin = name => path.join(import.meta.dirname, "..", "..", "bin", name);

// Runs the installed extension against a Pi stand-in, with ACC's real hook and
// MCP processes. Pi's own message queue is the `wakes` list.
export async function openPi(t, { deliveryPolicy, slowVersion = false, namesVersion = true } = {}) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-pi-hooks-")));
  const previous = { profile: process.env.PI_CODING_AGENT_DIR, update: process.env.ACC_NO_UPDATE_CHECK,
    path: process.env.PATH };
  // The installed Pi, whatever this machine has. Pi gives an extension its own
  // package; a `pi --version` that misses ACC's limit answers nothing.
  const clients = path.join(root, "bin");
  await mkdir(clients);
  await writeFile(path.join(clients, "pi"), slowVersion ? "#!/bin/sh\nexit 1\n" : "#!/bin/sh\necho 1.8.0\n",
    { mode: 0o755 });
  await writeFile(path.join(clients, "pi.cmd"), slowVersion ? "@exit /b 1\r\n" : "@echo 1.8.0\r\n");
  const own = path.join(root, "node_modules", "@earendil-works", "pi-coding-agent");
  await mkdir(own, { recursive: true });
  await writeFile(path.join(own, "package.json"), JSON.stringify({ name: "@earendil-works/pi-coding-agent",
    version: "1.8.0", type: "module", exports: "./index.js" }));
  await writeFile(path.join(own, "index.js"), namesVersion ? 'export const VERSION = "1.8.0";\n' : "export {};\n");
  process.env.PATH = `${clients}${path.delimiter}${previous.path}`;
  process.env.PI_CODING_AGENT_DIR = root;
  process.env.ACC_NO_UPDATE_CHECK = "1";
  const dataHome = path.join(root, "acc-data");
  const project = path.join(root, "project");
  await mkdir(project);
  const { changes: [extension] } = await createPiAdapter().install({ home: root, dataHome });
  if (deliveryPolicy !== undefined) {
    await recordInstall({ dataHome, adapterId: "pi", version: "1.8.0", artifacts: [], deliveryPolicy });
  }
  const { default: activate } = await import(pathToFileURL(path.join(extension, "index.ts")));
  // Pi loads the extension again for every session it opens.
  const load = async (id, reason = "startup", { hooks = true } = {}) => {
    const launcher = path.join(extension, "launcher.json");
    const config = await readFile(launcher, "utf8");
    if (!hooks) await writeFile(launcher, JSON.stringify({ ...JSON.parse(config), hook: undefined }));
    const handlers = new Map(), wakes = [];
    let mcp;
    activate({ on: (event, handler) => handlers.set(event, handler), sendUserMessage: text => wakes.push(text),
      registerMcpServer: (_name, config) => { mcp = config; } });
    const file = path.join(root, "sessions", `${id}.jsonl`);
    await handlers.get("session_start")({ reason }, { sessionManager: { getSessionId: () => id,
      getSessionFile: () => file, getCwd: () => project } });
    if (!hooks) await writeFile(launcher, config);
    return { participant: `pi-${id}`, mcp, wakes,
      turn: async () => (await handlers.get("before_agent_start")({ messageType: "user" }))?.message?.content,
      tool: (toolName, input) => handlers.get("tool_call")({ toolName, input }),
      close: reason => handlers.get("session_shutdown")({ reason }) };
  };
  const call = (env, name, args = {}) => new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [bin("acc-mcp.mjs")],
      { cwd: project, timeout: 30_000, env: { ...process.env, ACC_DATA_HOME: dataHome,
        ACC_MCP_WORKSPACE: project, ACC_PI_LAUNCH: "", ...env } }, (error, stdout) => {
        if (error) { reject(error); return; }
        const { result } = JSON.parse(stdout);
        if (result.isError) reject(new Error(JSON.stringify(result.content)));
        else resolve(result.structuredContent);
      });
    child.stdin.end(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name,
      arguments: args, _meta: { "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
        "io.modelcontextprotocol/clientCapabilities": {} } } })}\n`);
  });
  const hook = payload => new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [bin("acc-hook.mjs"), "pi"],
      { cwd: project, timeout: 30_000, env: { ...process.env, ACC_DATA_HOME: dataHome } },
      (error, stdout) => error ? reject(error) : resolve(stdout));
    child.stdin.end(JSON.stringify(payload));
  });
  const peer = (name, args) => call({ ACC_MCP_PARTICIPANT: "peer" }, name, args);
  const ownCall = (session, name, args) => call(session.mcp.env, name, args);
  const status = async participant => (await peer("acc_status")).participants
    .filter(item => item.participantId === participant);
  const opened = [];
  t.after(async () => {
    for (const session of opened) await session.close().catch(() => {});
    process.env.PATH = previous.path;
    if (previous.profile === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous.profile;
    if (previous.update === undefined) delete process.env.ACC_NO_UPDATE_CHECK;
    else process.env.ACC_NO_UPDATE_CHECK = previous.update;
    await removeFixture(root);
  });
  return { extension, project, dataHome, peer, own: ownCall, status, hook,
    load: async (...args) => { const session = await load(...args); opened.push(session); return session; } };
}

export const until = async (what, read) => {
  for (const end = Date.now() + 30_000; Date.now() < end;) {
    const value = await read();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return assert.fail(`timed out: ${what}`);
};
