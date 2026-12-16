import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./relay-start-win.ps1", import.meta.url));
// Room for the helper to leave the caller's job, compile its spawn code, and
// acknowledge the ready line. Every wait in that handshake ends at one deadline.
const OVERHEAD_MS = 25_000;

function resultFrom(text, final) {
  const lines = text.split(/\r?\n/);
  if (!final) lines.pop();
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try { return JSON.parse(trimmed); }
    catch { return { ok: false, reason: "unreadable ready line" }; }
  }
  return null;
}

/**
 * Start the relay outside a Windows job that kills its members when the
 * agent's command returns.
 *
 * Detached spawn stays in that job, so the relay prints its ready line and
 * then dies with the tool shell. Breakaway is not enough: a nested job can
 * accept it and the child still dies when the outer job closes.
 * Win32_Process.Create starts the helper outside the caller's job, and the
 * helper starts the relay. The endpoint travels on stdin and one private
 * pipe. It is not a command-line argument and it is not a file. The helper
 * keeps the relay only after this process has accepted the ready line.
 */
export function spawnRelayOutsideJob({ command, args, env, payload, readyMs,
  overheadMs = OVERHEAD_MS }) {
  const powershell = path.join(process.env.SystemRoot || "C:\\Windows",
    "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const budgetMs = readyMs + overheadMs;
  const deadlineAt = Date.now() + budgetMs;
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(powershell, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
        "-File", script, "-DeadlineAt", String(deadlineAt)], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    } catch {
      resolve({ ok: false, reason: "could not start" });
      return;
    }
    let buffer = "";
    let settled = false;
    let timer;
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout?.destroy();
      child.stdin?.destroy();
      try { child.kill(); } catch { /* the helper has already exited */ }
      resolve(result);
    };
    timer = setTimeout(() => finish({ ok: false, reason: "could not start" }), budgetMs);
    child.stdout.on("data", chunk => {
      buffer += chunk;
      const parsed = resultFrom(buffer, false);
      if (parsed) finish(parsed);
    });
    child.stdout.on("error", () => finish({ ok: false, reason: "could not start" }));
    child.stdin.on("error", () => finish({ ok: false, reason: "could not start" }));
    child.on("error", () => finish({ ok: false, reason: "could not start" }));
    child.on("close", () => finish(resultFrom(buffer, true) ?? { ok: false, reason: "could not start" }));
    let request;
    try {
      request = JSON.stringify({ command, args, env, payloadJson: JSON.stringify(payload), readyMs });
    } catch {
      finish({ ok: false, reason: "could not start" });
      return;
    }
    try { child.stdin.end(request); }
    catch { finish({ ok: false, reason: "could not start" }); }
  });
}
