import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { spawnRelay } from "../src/relay-start.mjs";
import { spawnRelayOutsideJob } from "../src/relay-start-win.mjs";

const execFileAsync = promisify(execFile);

const windows = process.platform === "win32" ? false : "this job restriction exists only on Windows";
const powershell = path.join(process.env.SystemRoot || "C:\\Windows",
  "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const driver = fileURLToPath(new URL("./relay-job.ps1", import.meta.url));
const helperScript = fileURLToPath(new URL("../src/relay-start-win.ps1", import.meta.url));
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
    // A pid the driver already saw dead must not be signalled: Windows may have
    // given that number to someone else. A live one is signalled only while its
    // creation time is still the one captured before the job closed.
    if (reported.alive === true && reported.pid > 0 && reported.start) {
      try {
        const { stdout } = await execFileAsync(powershell, ["-NoProfile", "-NonInteractive", "-Command",
          `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${Number(reported.pid)}" -Property CreationDate; if ($null -eq $p -or $null -eq $p.CreationDate) { '' } else { $p.CreationDate.ToFileTimeUtc().ToString() }`],
        { windowsHide: true });
        if (String(stdout).trim() === String(reported.start)) process.kill(reported.pid);
      } catch { /* already gone, or no longer the process the driver measured */ }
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

function encodeFrame(text) {
  const body = Buffer.from(text, "utf8");
  const out = Buffer.alloc(4 + body.length);
  out.writeInt32LE(body.length, 0);
  body.copy(out, 4);
  return out;
}

function readFrame(socket) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let length = null;
    const timer = setTimeout(() => reject(new Error("frame timeout")), 20_000);
    const onData = chunk => {
      chunks.push(chunk);
      const buf = Buffer.concat(chunks);
      if (length === null) {
        if (buf.length < 4) return;
        length = buf.readInt32LE(0);
        if (length < 2 || length > 8_388_608) {
          clearTimeout(timer);
          reject(new Error("bad frame"));
          return;
        }
      }
      if (buf.length >= 4 + length) {
        clearTimeout(timer);
        socket.off("data", onData);
        resolve(buf.subarray(4, 4 + length).toString("utf8"));
      }
    };
    socket.on("data", onData);
    socket.on("error", error => { clearTimeout(timer); reject(error); });
  });
}

async function bootPipe() {
  const name = `acc-boot-${randomBytes(16).toString("hex")}`;
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(`\\\\.\\pipe\\${name}`, () => resolve());
  });
  return { name, server };
}

/**
 * The helper's connection. A helper that exits or never connects fails the test
 * at once; otherwise the listening server would hold the test process open.
 */
function connectionFrom(server, helper, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the helper did not connect")), timeoutMs);
    const settle = (done, value) => { clearTimeout(timer); done(value); };
    server.once("connection", socket => settle(resolve, socket));
    helper.once("error", error => settle(reject, error));
    helper.once("close", code => settle(reject, new Error(`the helper exited with ${code} before connecting`)));
  });
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

test("a start that gives up does not leave its child running", { skip: windows }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "acc-relay-give-up-"));
  const pidFile = path.join(dir, "pid.txt");
  const code = `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));`
    + "setInterval(()=>{},1000)";
  try {
    const result = await spawnRelayOutsideJob({ command: process.execPath, args: ["-e", code],
      env: process.env, payload: {}, readyMs: 400, overheadMs: 12_000 });
    assert.equal(result.ok, false, result.reason);
    let pidText = "";
    for (let attempt = 0; attempt < 40 && pidText === ""; attempt += 1) {
      pidText = await readFile(pidFile, "utf8").catch(() => "");
      if (pidText === "") await delay(100);
    }
    assert.match(pidText, /^\d+$/);
    const pid = Number(pidText);
    let alive = true;
    for (let attempt = 0; attempt < 50 && alive; attempt += 1) {
      try { process.kill(pid, 0); } catch { alive = false; }
      if (alive) await delay(100);
    }
    assert.equal(alive, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the helper stops the relay when the start pipe closes without an acknowledgement", {
  skip: windows,
}, async t => {
  const { name, server } = await bootPipe();
  const deadlineAt = Date.now() + 20_000;
  const helper = spawn(powershell, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
    "-File", helperScript, "-Helper", "-Pipe", name, "-ServerPid", String(process.pid),
    "-DeadlineAt", String(deadlineAt)], { windowsHide: true, stdio: "ignore" });
  t.after(() => {
    try { helper.kill(); } catch { /* already gone */ }
    server.close();
  });
  const socket = await connectionFrom(server, helper);
  const code = "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{"
    + "process.stdout.write(JSON.stringify({ok:true,pid:process.pid})+'\\n');setInterval(()=>{},1000)})";
  socket.write(encodeFrame(JSON.stringify({
    command: process.execPath, args: ["-e", code],
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH },
    payloadJson: JSON.stringify({ token: "sample" }), readyMs: 8_000,
  })));
  const reported = JSON.parse(await readFrame(socket));
  assert.equal(reported.ok, true);
  socket.destroy();
  let alive = true;
  for (let attempt = 0; attempt < 50 && alive; attempt += 1) {
    try { process.kill(reported.pid, 0); } catch { alive = false; }
    if (alive) await delay(100);
  }
  assert.equal(alive, false);
});

test("the helper does not run a command offered by someone else's pipe", { skip: windows }, async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "acc-relay-stranger-"));
  const marker = path.join(dir, "ran.txt");
  const { name, server } = await bootPipe();
  const deadlineAt = Date.now() + 30_000;
  const helper = spawn(powershell, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
    "-File", helperScript, "-Helper", "-Pipe", name, "-ServerPid", "4",
    "-DeadlineAt", String(deadlineAt)], { windowsHide: true, stdio: "ignore" });
  t.after(async () => {
    try { helper.kill(); } catch { /* already gone */ }
    server.close();
    await rm(dir, { recursive: true, force: true });
  });
  const exited = new Promise(resolve => helper.once("close", resolve));
  const socket = await connectionFrom(server, helper);
  // The helper hangs up as soon as it sees whose pipe this is, so the write
  // below may find a broken pipe. Its exit and the marker decide the test.
  socket.on("error", () => {});
  const code = `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`;
  socket.write(encodeFrame(JSON.stringify({
    command: process.execPath, args: ["-e", code], env: { PATH: process.env.PATH },
    payloadJson: "{}", readyMs: 5_000,
  })));
  const timeout = new Promise(resolve => setTimeout(resolve, 15_000, "timeout").unref());
  assert.equal(await Promise.race([exited, timeout]), 0);
  assert.equal(await readFile(marker, "utf8").catch(() => ""), "");
});
