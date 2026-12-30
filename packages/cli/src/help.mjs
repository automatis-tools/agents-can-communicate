import { CLAIM_ENFORCEMENTS, CLAIM_MODES, GENERIC_MESSAGE_KINDS, HANDOFF_STATUSES,
  INTENT_MODES, INTENT_STATES, MESSAGE_KINDS, OBLIGATIONS } from "@agents-can-communicate/protocol";
import { LIVE_POLICIES } from "@agents-can-communicate/installer/live-policy";

import { COMMANDS, commandSpec } from "./args.mjs";
import { ADAPTER_IDS } from "./adapter-catalog.mjs";
import { needsOwner } from "./session-owner.mjs";

/**
 * What `acc` says to a person who has just installed it.
 *
 * The list of commands is read from the command table, so a command that exists
 * is always listed. Only the heading a command sits under and its one line are
 * written here, and the tests prove both cover every command in the table.
 *
 * Per-command help also reads the parser's option table, and exposes the
 * protocol's enum choices before a caller has to attempt a mutation.
 */
const GROUPS = Object.freeze([
  ["Set up", ["install", "uninstall", "doctor", "config", "landing", "prune"]],
  ["In a session", ["status", "sync", "work", "claim", "release", "inbox", "reply",
    "ack", "message", "request", "withdraw", "finish"]],
  ["Session lifecycle", ["attach", "heartbeat", "detach"]],
  ["About acc", ["help", "version", "update"]],
]);

const SUMMARY = Object.freeze({
  install: "install adapters for the clients on this machine",
  uninstall: "remove what acc wrote, keep what you edited",
  doctor: "clients, versions, install health, and what to run next",
  config: "write or check acc.workspace.json (init | validate)",
  landing: "make sessions here finish with branches that merge (on | off | status | ready)",
  status: "who else is here, what they hold, how protected this workspace is",
  prune: "report what this workspace no longer needs; --apply to reclaim it",
  sync: "events since a cursor, or bounded message history",
  work: "publish what this session is doing, or --clear when it has stopped",
  claim: "reserve resources atomically; exit 5 when a peer holds one",
  release: "give selected claims back, or --all for this session",
  ack: "acknowledge receipt without accepting work or writing an answer",
  message: "send a typed message to named participants",
  inbox: "list pending message headers; --message reads one complete message",
  reply: "reply to one message and acknowledge it in the same operation",
  request: "ask another agent to do something in a reply-required message",
  withdraw: "withdraw your own pending question or request, with a reason",
  finish: "write the handoff and release what this session held",
  attach: "open a manual session and return its session/generation pair",
  heartbeat: "say the session is still alive",
  detach: "close a session",
  help: "list commands, or inspect one with acc help <command>",
  version: "print the version that is installed",
  update: "install a newer acc and refresh clients; --check only reports",
});

/** The same list `acc help --json` returns, so a tool can read it too. */
export function describeCommands() {
  return GROUPS.map(([heading, names]) => ({
    heading,
    commands: names.map(name => ({
      name,
      summary: SUMMARY[name],
      required: COMMANDS[name].required ?? [],
      subcommands: COMMANDS[name].subcommands ?? [],
    })),
  }));
}

const DOCS = "https://github.com/automatis-tools/agents-can-communicate"
  + "/blob/main/docs/CLI.md";

const CHOICES = Object.freeze({
  work: { mode: INTENT_MODES, state: INTENT_STATES },
  claim: { mode: CLAIM_MODES, enforcement: CLAIM_ENFORCEMENTS },
  finish: { status: HANDOFF_STATUSES },
  message: { type: GENERIC_MESSAGE_KINDS, obligation: OBLIGATIONS },
  sync: { scope: ["delta", "full", "history"], type: MESSAGE_KINDS },
  install: { delivery: LIVE_POLICIES, adapter: ADAPTER_IDS, indicator: ["on", "off"] },
  uninstall: { adapter: ADAPTER_IDS },
});

const NOTES = Object.freeze({
  landing: ["On by default; off turns it off for the workspace, and on brings it back.",
    "With it on, a session whose branch is finished is asked at the end of the turn, in each worktree it worked in, to make that branch merge with a peer's finished one when both changed the same file, through a trial merge in a temporary worktree. A branch is finished when it is pushed, or when its session runs `acc landing ready` in its worktree (or names it with --worktree); until then nothing is asked.",
    "ready counts for the running turn, and takes the session and generation of the ACC hook header.",
    "ACC itself never commits, merges or pushes. Claude Code turns can be held; Codex uses the same answer but is not yet observed; commits from every client land."],
  doctor: ["--repair completes recoverable writes without changing the store contract.",
    "--migrate-store moves a contract 6 or 7 store to contract 8 after old clients and unmanaged store users stop, as ACC does itself after an update; it cannot be combined with --repair."],
  install: ["Without --delivery, every client that can receive live delivery gets the actionable policy; an off you chose stays.",
    "--indicator on|off controls the compact indicator in supported clients; omission preserves the saved choice (initially off).",
    "--delivery actionable|all sets the policy and completes its setup; --delivery off disables incoming automatic requests.",
    "A dry run does not write configuration or start a service. Service readiness does not establish a session binding."],
  attach: ["Native hooks already manage their own session. Attach only for a manual CLI session.",
    "Keep the returned session and generation together for subsequent calls.",
    "--cadence is a positive interval in milliseconds."],
  work: ["Provide --summary unless using --clear. Default mode: edit; default state: active."],
  claim: ["--lease is in seconds. Default mode: exclusive; default enforcement: advisory.",
    "Repeat --resource for an atomic batch. A conflict changes no claims, including existing leases.",
    "--wait <seconds> (1..600) claims a held resource as soon as it is released or its lease ends; exit 5 when the time is up.",
    "A file that a peer claims in another checkout is another file: the claim succeeds and names the peer.",
    "For files, use file:src/a.mjs or file:src/**. Duplicate canonical resources are rejected."],
  release: ["Choose repeated --claim, repeated --resource, or --all. Never combine selector families.",
    "Explicit lists succeed completely or change no claims. --all releases only this session's claims and keeps it open.",
    "An empty --all succeeds. A repeated explicit release of missing claims remains an error.",
    "Releasing another owner's claim requires human or policy authority and a single selector."],
  message: ["Default type: note. question/request require --to and obligation reply; note uses none.",
    "decision permits none, or acknowledge when addressed. Use reply for answers and finish for handoffs.",
    "For decisions, repeat --supersedes or --withdraws with 1..16 prior decision IDs; never combine the two.",
    "Changes inherit target recipients and authors, including offline participants. Any peer may record a change; competing branches remain visible."],
  inbox: ["Without --message, returns read-only {items, nextCursor} summary pages, newest first.",
    "Default: 20 items, at most 12000 bytes of formatted page JSON. --limit accepts 1..500.",
    "Continue with --cursor <nextCursor>; omit it to see new arrivals. Listing never retrieves bodies.",
    "Replaced decisions leave the pending list without changing receipts; exact inbox and history retain them.",
    "--message reads one complete addressed message, including acknowledged mail; do not combine with cursor or limit.",
    "Exact reads return a one-item array. Acknowledged inspection leaves the receipt unchanged.",
    "--wait <seconds> (1..600) returns the first page once a message for you is recorded after it starts, or when the time passes; the page adds wait {arrived, waitedMs}. It reads no body and changes no receipt; do not combine with message or cursor."],
  withdraw: ["Withdraws a question or request you sent. Each recipient that has not answered stops owing one.",
    "Those recipients get a note with --reason in the same thread; their receipts become acknowledged with extensions.withdrawn.",
    "Refused when every recipient already answered or acknowledged it. Decisions use message --withdraws instead."],
  sync: ["Default delta uses 16-digit event cursors. full adds an unbounded diagnostic snapshot.",
    "history lists read-only message summaries, newest first: default 20 items, at most 12000 bytes of formatted page JSON.",
    "With history, --type filters before paging; --cursor takes the complete message ID in nextCursor.",
    "history --type decision --current lists terminal decisions and withdrawals, including conflicts. Current means no recorded successor, not consensus.",
    "history --message reads one complete historical message without changing receipts; do not combine with cursor, limit, or type."],
  ack: ["An unanswered question/request requires reply; ack refuses without changing its receipt.",
    "Acknowledgement does not prevent a later reply."],
  reply: ["Returns the outgoing message/delivery plus the original acknowledged receipt.",
    "May follow ack or an earlier answer. Reuse a client-message-id only for the same send retry."],
  finish: ["Default status: partial. Records a handoff, releases claims, and closes this ACC session.",
    "Status describes the original goal; neither partial nor an acknowledged receipt means the peer accepted work."],
  config: ["init writes optional workspace configuration; validate only checks it.",
    "Use acc config <subcommand> --help for its options."],
  update: ["Run acc update to install the latest release and refresh client integrations.",
    "Use acc update --check to only report whether a newer release exists.",
    "An initial acc install enables automatic updates; reinstalling preserves your choice. Activation waits for active clients and ACC processes.",
    "--auto on|off changes automatic updates; --pin VERSION holds an exact stable version; --pin none follows stable releases.",
    "An eligible Codex service restart asks once; a detached worker waits for idle work and verifies completion. Open clients disconnect; acc doctor reports progress.",
    "--yes explicitly consents to that restart without a prompt; --check never schedules maintenance.",
    "--apply remains accepted as a compatibility alias for acc update."],
});

const CONFIG_HELP = Object.freeze({
  init: { summary: "write optional workspace configuration",
    notes: ["init requires confirmation or --yes. --force bypasses the active-session check; an existing config is never overwritten."] },
  validate: { summary: "check optional workspace configuration",
    notes: ["Checks acc.workspace.json in the selected directory without writing it."] },
});

export function describeCommand(name, subcommand) {
  const spec = commandSpec(name, subcommand);
  const detail = name === "config" ? CONFIG_HELP[subcommand] : undefined;
  return { name, summary: detail?.summary ?? SUMMARY[name],
    ...(subcommand === undefined ? {} : { subcommand }),
    required: spec.required ?? [], optional: spec.optional ?? [],
    repeated: spec.repeated ?? [], flags: spec.flags ?? [],
    subcommands: spec.subcommands ?? [], choices: CHOICES[name] ?? {},
    notes: [...(detail?.notes ?? NOTES[name] ?? []), ...(needsOwner(name)
      ? ["Use your own --session and --generation from the ACC hook or manual attach; never a peer's pair."]
      : [])] };
}

export function commandHelpText(command) {
  const { name, summary, subcommand, subcommands, choices, notes } = command;
  const suffix = subcommand !== undefined ? ` ${subcommand}`
    : subcommands.length > 0 ? ` <${subcommands.join("|")}>` : "";
  const lines = [`acc ${name} - ${summary}`, "", `Usage: acc ${name}${suffix} [options]`, ""];
  for (const [key, label] of [["required", "Required"], ["optional", "Optional"],
    ["repeated", "Repeatable"], ["flags", "Flags"]]) {
    const options = command[key].filter(option => key !== "repeated" || !command.required.includes(option));
    if (options.length === 0) continue;
    lines.push(`${label}:`);
    for (const option of options) {
      const value = key === "flags" ? "" : ` <${choices[option]?.join("|") ?? "value"}>`;
      const repeatable = key === "required" && command.repeated.includes(option) ? " (repeatable)" : "";
      lines.push(`  --${option}${value}${repeatable}`);
    }
    lines.push("");
  }
  const globals = ["--json", "--help", "-h"];
  if (!["install", "uninstall", "update", "help", "version"].includes(name)) {
    globals.push("--cwd <path>");
    if (name !== "config" || subcommand !== "validate") globals.push("--workspace <config|acc://reference>");
  }
  lines.push(`Global: ${globals.join(", ")}`, "", ...notes,
    `Full reference: ${DOCS}`);
  return lines.join("\n");
}

export function helpText() {
  const width = Math.max(...Object.keys(COMMANDS).map(name => name.length)) + 4;
  const lines = ["acc - coordinate the agent sessions you already opened", ""];
  for (const { heading, commands } of describeCommands()) {
    lines.push(heading);
    for (const { name, summary } of commands) {
      lines.push(`  ${`acc ${name}`.padEnd(width)}  ${summary}`);
    }
    lines.push("");
  }
  // The longer reference is linked to the repository named in the manifest;
  // installed command help supplies local syntax without needing that link.
  lines.push("Every command takes --json for machine output.",
    "Use acc <command> --help or acc help <command> for options and accepted values.",
    `Full reference: ${DOCS}`);
  return lines.join("\n");
}
