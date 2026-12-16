import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizedEvent, shellWriteTargets } from "@agents-can-communicate/adapter-sdk";
import { AccError, EXIT } from "@agents-can-communicate/protocol";
import { endpointName, SESSION_ID, wakeIdentity } from "./endpoint-store.mjs";

// The Pi extension is the only caller. It names the Pi event it handles and
// sends what ACC needs from it: no prompt, file contents or tool result.
const KIND_BY_EVENT = Object.freeze({ session_start: "sessionStart", before_agent_start: "beforeTurn",
  tool_call: "beforeTool", session_shutdown: "sessionEnd" });
const CREDENTIAL = /^[a-f0-9]{64}$/;
const UNICODE_SPACES = /[  -   　]/g;

// The file Pi's write and edit tools will open for this argument. Pi drops a
// leading @, reads a drive spelled for a POSIX shell, and expands ~ and file:
// URLs. A guard that read the argument literally would check a different file.
export function toolPath(input, { home = os.homedir(), platform = process.platform } = {}) {
  let value = input.replace(UNICODE_SPACES, " ");
  if (value.startsWith("@")) value = value.slice(1);
  if (platform === "win32") {
    const drive = value.includes("\\") ? null : /^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i.exec(value);
    if (drive) value = `${drive[1].toUpperCase()}:\\${(drive[2] ?? "").replaceAll("/", "\\")}`;
  }
  if (value === "~") return home;
  if (value.startsWith("~/") || platform === "win32" && value.startsWith("~\\")) {
    return path.join(home, value.slice(2));
  }
  if (/^file:\/\//.test(value)) {
    try { return fileURLToPath(value); } catch { return value; }
  }
  return value;
}

function targetsOf(tool, input) {
  if (tool === "bash") return shellWriteTargets(input?.command);
  if (tool !== "write" && tool !== "edit") return [];
  return typeof input?.path === "string" && input.path !== "" ? [toolPath(input.path)] : [];
}

export function normalizePiHook(payload) {
  const kind = KIND_BY_EVENT[payload?.hook_event_name];
  if (kind === undefined) {
    throw new AccError(EXIT.DATA, "unrecognised Pi hook event", { event: payload?.hook_event_name ?? null });
  }
  if (!SESSION_ID.test(payload.session_id ?? "") || !path.isAbsolute(payload.cwd ?? "")) {
    throw new AccError(EXIT.DATA, "hook payload has no session id or working directory", { event: payload.hook_event_name });
  }
  const tool = typeof payload.tool_name === "string" ? payload.tool_name : null;
  return normalizedEvent({ kind, sessionId: payload.session_id, cwd: payload.cwd, tool,
    targets: kind === "beforeTool" ? targetsOf(tool, payload.tool_input) : [],
    endReason: kind === "sessionEnd" && typeof payload.reason === "string" && payload.reason !== ""
      ? payload.reason : null });
}

// The proof of the launch that sent this hook. Peers can read a launch's name in
// ACC's records, so the name commits to a credential that only the launch has.
// The credential travels on stdin, so no process that the hook starts inherits it.
export function launchOfHook(payload) {
  const { file, credential } = payload?.launch ?? {};
  const key = typeof file === "string" && endpointName(file);
  if (!key || key.sessionId !== payload.session_id || !CREDENTIAL.test(credential ?? "")
    || !wakeIdentity(credential).startsWith(key.proof)) return null;
  return { file, credential, instance: file, clientPid: key.pid };
}

// One JSON line, which the extension turns into what Pi acts on.
const answer = value => ({ stdout: `${JSON.stringify(value)}\n`, stderr: "", exitCode: 0 });
export const denyOutcome = reason => answer({ block: true, reason });
export const injectOutcome = context => context === "" ? { stdout: "", stderr: "", exitCode: 0 }
  : answer({ context });

// Pi reaches ACC through its own tools, which already act as this session.
export const contextReads = Object.freeze({ inbox: "`acc_inbox`", status: "`acc_status`",
  message: id => `\`acc_inbox\` with messageId \`${id}\``,
  history: id => `\`acc_sync\` with scope \`history\` and messageId \`${id}\`` });
