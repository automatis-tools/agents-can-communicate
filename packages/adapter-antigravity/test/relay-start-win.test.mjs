import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { spawnRelay } from "../src/relay-start.mjs";

const windows = process.platform === "win32" ? false : "this job restriction exists only on Windows";
const powershell = path.join(process.env.SystemRoot || "C:\\Windows",
  "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const driver = fileURLToPath(new URL("./relay-job.ps1", import.meta.url));
const relayStart = pathToFileURL(fileURLToPath(new URL("../src/relay-start.mjs", import.meta.url))).href;
const childCode = "process.stdout.write(JSON.stringify({ok:true,pid:process.pid})+'\\n');setInterval(()=>{},1000)";

function workerSource() {
  return [
    'import { spawn } from "node:child_process";',
    'import { writeFile } from "node:fs/promises";',
    `import { spawnRelay } from ${JSON.stringify(relayStart)};`,
    "const mode = process.argv[2];",
    "const out = process.argv[3];",
    `const code = ${JSON.stringify(childCode)};`,
    "const report = async payload => { await writeFile(out, JSON.stringify(payload)); };",
    "if (mode === 'detached') {",
    "  const child = spawn(process.execPath, ['-e', code], { detached: true, windowsHide: true,",
    "    stdio: ['ignore', 'pipe', 'ignore'] });",
    "  let buffer = '';",
    "  const line = await new Promise(resolve => {",
    "    const timer = setTimeout(() => resolve(''), 10000);",
    "    child.stdout.on('data', chunk => {",
    "      buffer += chunk;",
    "      const newline = buffer.indexOf('\\n');",
    "      if (newline !== -1) { clearTimeout(timer); resolve(buffer.slice(0, newline)); }",
    "    });",
    "  });",
    "  child.unref();",
    "  const parsed = JSON.parse(line);",
    "  await report({ ok: true, pid: parsed.pid });",
    "  process.exit(0);",
    "}",
    "const result = await spawnRelay({ command: process.execPath, args: ['-e', code], env: process.env,",
    "  payload: { conversationId: 'c1' }, readyMs: 20000 });",
    "await report(result);",
    "",
  ].join("\n");
}

async function runInJob(t, mode) {
  const dir = await mkdtemp(path.join(tmpdir(), "acc-relay-job-"));
  const out = path.join(dir, "out.json");
  const result = path.join(dir, "result.json");
  const worker = path.join(dir, "worker.mjs");
  await writeFile(worker, workerSource());
  const child = spawn(powershell, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
    "-File", driver, process.execPath, worker, mode, out, result],
  { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", chunk => { stderr += chunk; });
  const code = await new Promise(resolve => child.on("close", resolve));
  const reported = JSON.parse(await readFile(result, "utf8"));
  t.after(async () => {
    if (Number.isInteger(reported.pid) && reported.pid > 0) {
      try { process.kill(reported.pid); } catch { /* already gone */ }
    }
    await rm(dir, { recursive: true, force: true });
  });
  assert.equal(code, 0, reported.reason || stderr);
  return reported;
}

test("detached spawn dies when its kill-on-close job closes", { skip: windows }, async t => {
  const reported = await runInJob(t, "detached");
  assert.equal(reported.ok, true, reported.reason);
  assert.equal(reported.inJob, true);
  assert.equal(reported.alive, false);
});

test("the relay started from that job is outside it and still alive", { skip: windows }, async t => {
  const reported = await runInJob(t, "relay");
  assert.equal(reported.ok, true, reported.reason);
  assert.equal(reported.inJob, false);
  assert.equal(reported.alive, true);
});

test("the endpoint is on the relay's stdin and on no command line", { skip: windows }, async () => {
  const token = randomBytes(16).toString("hex");
  const code = "const {execFileSync}=require('node:child_process');"
    + "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{"
    + "const token=JSON.parse(s).token;"
    + "const listed=execFileSync(process.env.SystemRoot+'\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe',"
    + "['-NoProfile','-NonInteractive','-Command','Get-CimInstance Win32_Process | Select-Object -ExpandProperty CommandLine'],"
    + "{encoding:'utf8',maxBuffer:32*1024*1024,windowsHide:true});"
    + "process.stdout.write(JSON.stringify({ok:true,onStdin:token===process.env.ACC_RELAY_EXPECT,onCommandLine:listed.includes(token)})+'\\n');"
    + "});";
  const result = await spawnRelay({ command: process.execPath, args: ["-e", code],
    env: { ...process.env, ACC_RELAY_EXPECT: token }, payload: { token }, readyMs: 30_000 });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.onStdin, true);
  assert.equal(result.onCommandLine, false);
});
