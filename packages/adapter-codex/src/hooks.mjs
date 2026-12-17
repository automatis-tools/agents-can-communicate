import { normalizedEvent, shellWriteTargets } from "@agents-can-communicate/adapter-sdk";
import { AccError, EXIT } from "@agents-can-communicate/protocol";

// The event names are settled: they are an enum in the installed 0.147.0 binary,
// listed in packages/adapter-codex/COMPATIBILITY.md. What is not settled is the
// payload a hook receives on stdin - nothing published or bundled describes it,
// and the binary's HookRunSummary describes a hook's result rather than its
// input.
export const CODEX_HOOK_EVENTS = Object.freeze(["PreToolUse", "PermissionRequest",
  "PostToolUse", "PreCompact", "PostCompact", "SessionStart", "SessionEnd",
  "UserPromptSubmit", "SubagentStart", "SubagentStop", "Stop"]);

const KIND_BY_EVENT = Object.freeze({
  SessionStart: "sessionStart",
  SessionEnd: "sessionEnd",
  UserPromptSubmit: "beforeTurn",
  PreToolUse: "beforeTool",
  PostToolUse: "afterTool",
  Stop: "turnEnd",
  SubagentStart: "childStart",
  SubagentStop: "childEnd",
});

// Field names are read from a capture rather than assumed. A capture is a real
// payload recorded from a real Codex session; see fixtures/README.md.
const FIELD_CANDIDATES = Object.freeze({
  sessionId: ["session_id", "sessionId", "thread_id", "threadId"],
  cwd: ["cwd", "working_directory", "workspace_root"],
  model: ["model", "model_slug"],
  parentSessionId: ["parent_thread_id", "parentSessionId", "parent_session_id"],
  tool: ["tool_name", "toolName", "tool"],
  permissionMode: ["permission_mode"],
  turnId: ["turn_id"],
  event: ["hook_event_name", "eventName", "event_name"],
});

const pick = (payload, names) => {
  for (const name of names) {
    if (typeof payload?.[name] === "string" && payload[name] !== "") return payload[name];
  }
  return null;
};

/**
 * Normalise a Codex hook payload.
 *
 * This refuses to guess. If the payload does not carry a recognised event name
 * and session identifier, it throws rather than inventing a session - an
 * adapter that silently normalises an unrecognised shape would attach the wrong
 * session, or a new one on every hook, and look like it was working.
 */
export function normalizeCodexHook(payload) {
  const event = pick(payload, FIELD_CANDIDATES.event);
  if (event === null || !CODEX_HOOK_EVENTS.includes(event)) {
    throw new AccError(EXIT.DATA,
      "unrecognised Codex hook payload: no known event field", { received: payload });
  }
  const sessionId = pick(payload, FIELD_CANDIDATES.sessionId);
  const cwd = pick(payload, FIELD_CANDIDATES.cwd);
  if (sessionId === null || cwd === null) {
    throw new AccError(EXIT.DATA,
      "unrecognised Codex hook payload: no session id or working directory",
      { event, received: Object.keys(payload ?? {}) });
  }
  const tool = pick(payload, FIELD_CANDIDATES.tool);
  return normalizedEvent({
    kind: KIND_BY_EVENT[event] ?? "other",
    sessionId,
    cwd,
    model: pick(payload, FIELD_CANDIDATES.model),
    parentSessionId: pick(payload, FIELD_CANDIDATES.parentSessionId),
    tool,
    targets: writeTargets(tool, payload?.tool_input),
    permissionMode: pick(payload, FIELD_CANDIDATES.permissionMode),
    turnId: pick(payload, FIELD_CANDIDATES.turnId),
  });
}

// This client's editor takes no path argument at all: the paths live inside the
// patch body, one per operation, so a single call can touch several files.
// Reading `tool_input.path` here - the shape every other harness uses - would
// find nothing and leave every edit unguarded.
const PATCH_ENVELOPE = "*** Begin Patch";
const PATCH_OPERATION = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/;
const PATCH_MOVE = /^\*\*\* Move to: (.+)$/;

/**
 * Paths an `apply_patch` call would write, read out of the patch envelope.
 *
 * A rename writes both sides, so both are returned. The `+`/`-` content lines
 * are never read: they are the file's contents, which ACC has no use for.
 */
export function patchTargets(tool, input) {
  const body = input?.command ?? input?.patch ?? input?.input;
  if (typeof body !== "string") return [];
  if (tool !== "apply_patch" && !body.trimStart().startsWith(PATCH_ENVELOPE)) return [];
  const targets = [];
  for (const line of body.split("\n")) {
    const operation = PATCH_OPERATION.exec(line) ?? PATCH_MOVE.exec(line);
    if (operation !== null) targets.push(operation[1].trim());
  }
  return targets;
}

/**
 * The paths a tool call would write.
 *
 * The guard is wired to three tool names here, and which one a shell command
 * arrives under is a property of the model's metadata rather than of this
 * config. So the shape decides instead of the name: a patch envelope is read as
 * a patch, and any other command string is read as a shell command. Reading
 * positions in that command are left alone.
 */
export function writeTargets(tool, input) {
  const patched = patchTargets(tool, input);
  if (patched.length > 0) return patched;
  const command = input?.command ?? input?.input;
  if (typeof command !== "string") return [];
  if (command.trimStart().startsWith(PATCH_ENVELOPE)) return [];
  return shellWriteTargets(command);
}

/**
 * Deny a tool call the way this client understands it.
 *
 * Alone among the four, this one has no structured reply: a hook denies by
 * exiting 2 with the reason on stderr. Observed on 0.147.0 for both a shell
 * command and a file edit - the edit never reached disk, and the model reported
 * the reason back to the user in its own words.
 *
 * Returning JSON on stdout here, which is what the other three want, denies
 * nothing at all.
 */
export function denyOutcome(reason) {
  return { stdout: "", stderr: reason, exitCode: 2 };
}

/**
 * Keep a turn open at its end: a Stop hook that answers `block` hands its reason
 * to the model, which goes on working. Used only for landing.
 */
export function holdTurnOutcome({ reason }) {
  return { stdout: `${JSON.stringify({ decision: "block", reason })}\n`, stderr: "", exitCode: 0 };
}

export function allowOutcome() {
  return { stdout: "", stderr: "", exitCode: 0 };
}

/**
 * Context for the next turn.
 *
 * This client wraps nothing: a UserPromptSubmit hook's plain stdout arrives at
 * the model as a `developer` role message, verbatim, so the ordinary injection
 * is plain text. Codex also parses a JSON answer - 0.147.0, 0.155.1 and 0.159.1
 * took `hookSpecificOutput.additionalContext` into the same developer message
 * and kept the envelope out of the conversation, measured 2026-09-29 - which
 * is how a notice for the user rides beside the context.
 *
 * The developer role is the most direct channel of the four, which is a reason
 * to be careful with what goes into it: anything a peer wrote must stay framed
 * as data, because at this role the model reads text as instruction.
 */
export function injectOutcome(context, notice) {
  if (typeof notice?.userMessage !== "string") return { stdout: context, stderr: "", exitCode: 0 };
  // A line the user must see rides as the hook's systemMessage, which Codex
  // shows in the chat and never sends to the model; the context goes to the
  // model as additionalContext, the same developer message plain text becomes.
  // Measured with a probe hook on 0.147.0, 0.155.1 and 0.159.1. Only the ask's
  // one turn prints JSON; every other turn keeps the plain text above.
  return { stdout: JSON.stringify({ systemMessage: notice.userMessage,
    hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: context } }),
  stderr: "", exitCode: 0 };
}

/**
 * A line for the user when a hook fails open for a reason they can act on: the
 * hook's `systemMessage`, which Codex shows in the chat and never sends to the
 * model (0.147.0, 0.155.1 and 0.159.1). Only on a session start and before a
 * turn, the two events where that display was measured.
 */
export function failOpenNotice({ kind, message }) {
  if (kind !== "sessionStart" && kind !== "beforeTurn") return null;
  return JSON.stringify({ systemMessage: message });
}
