import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LIMIT = 64 * 1024;

function stopTree(child) {
  if (!Number.isInteger(child?.pid) || child.pid <= 0) return;
  if (process.platform !== "win32") {
    // detached creates a new group for this command, never for the host client.
    try { process.kill(-child.pid, "SIGKILL"); } catch { /* Already gone. */ }
    return;
  }
  // Keep the owned launcher alive until taskkill discovers its descendants.
  // Killing it first loses that relationship; an exited PID must never be reused.
  if (child.exitCode !== null || child.signalCode !== null) return;
  const root = process.env.SystemRoot ?? process.env.SYSTEMROOT ?? "C:\\Windows";
  // Cleanup can outlive the indicator's deadline, including its process exit.
  const killer = spawn(path.win32.join(root, "System32", "taskkill.exe"),
    ["/pid", String(child.pid), "/T", "/F"], { detached: true, windowsHide: true, stdio: "ignore" });
  return new Promise(resolve => {
    killer.once("error", resolve);
    killer.once("exit", resolve);
    killer.unref();
  });
}

// The original command receives the original stdin. Cancellation belongs to
// the indicator request; its timeout must not leave another polling process.
export async function previousOutput(previous, payload, timeout, signal) {
  if (signal?.aborted || previous?.enabled === false
      || ["builtin", "disabled", "off", "none", "hidden"].includes(previous?.type)
      || typeof previous?.command !== "string" || !previous.command) return "";
  return new Promise(resolve => {
    let child, timer, settled = false, text = "";
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      // Continue draining stdout until Windows has stopped the tree. Closing
      // it first can make the shell exit before taskkill inspects its children.
      let cleanup;
      try { cleanup = stopTree(child); } catch { /* Cleanup must fail open. */ }
      const complete = () => resolve(text.slice(0, LIMIT).trimEnd());
      const release = () => {
        child?.stdin?.destroy();
        child?.stdout?.destroy();
        if (child?.connected) child.disconnect();
        child?.unref();
        complete();
      };
      if (!cleanup) {
        release();
        return;
      }
      // Let a slow taskkill keep working after the caller's wait expires. Keep
      // draining stdout, but let the indicator exit while cleanup is in flight.
      child.stdin?.unref();
      child.stdout?.unref();
      child.channel?.unref();
      child.unref();
      const wait = setTimeout(complete, 1000);
      cleanup.then(() => {
        clearTimeout(wait);
        release();
      });
    };
    try {
      const windows = process.platform === "win32";
      child = windows
        ? spawn(process.execPath, [fileURLToPath(new URL("./indicator-previous-windows.mjs", import.meta.url)), previous.command],
          { detached: true, stdio: ["pipe", "pipe", "ignore", "ipc"], windowsHide: true })
        : spawn(previous.command, { shell: true, detached: true,
          stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
      child.stdout.on("data", chunk => {
        if (settled) return;
        text += chunk;
        if (Buffer.byteLength(text) > LIMIT) finish();
      });
      child.stdin.on("error", () => {});
      child.once("error", finish);
      child.once("close", finish);
      signal?.addEventListener("abort", finish, { once: true });
      // The command budget starts when the Windows launcher starts the shell.
      // Startup is bounded too; the enclosing indicator deadline can abort both.
      timer = setTimeout(finish, windows ? 1000 : timeout);
      if (windows) child.once("message", message => {
        if (settled || message !== "started") return;
        clearTimeout(timer);
        timer = setTimeout(finish, timeout);
      });
      child.stdin.end(payload);
      if (signal?.aborted) finish();
    } catch { finish(); }
  });
}
