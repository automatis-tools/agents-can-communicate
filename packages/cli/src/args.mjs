import { AccError, EXIT } from "@agents-can-communicate/protocol";
import { commandPrefix, GLOBAL_OPTIONS } from "./managed-runtime/command-prefix.mjs";

// Native adapters manage session lifecycle automatically. Manual CLI sessions
// use attach, heartbeat, and detach; both paths are described in command help.
//
// `--session` and `--generation` are optional on every agent-facing command:
// an operator may instead configure the explicit owner pair in the environment
// (see session-owner.mjs). Public status/sync also work without an owner pair.
// A public session id alone proves nothing. Heartbeat and detach always require
// both arguments; attach creates and returns the pair.
export const COMMANDS = Object.freeze({
  attach: { required: ["participant"], optional: ["harness", "cadence", "parent", "session"] },
  heartbeat: { required: ["session", "generation"], optional: [] },
  detach: { required: ["session", "generation"], optional: [] },
  sync: { required: [], optional: ["session", "generation", "cursor", "limit", "scope",
    "message", "type"], flags: ["current"] },
  work: { required: [], optional: ["session", "generation", "summary", "mode",
    "state"], repeated: ["hint"], flags: ["clear"] },
  claim: { required: ["resource"],
    optional: ["session", "generation", "mode", "enforcement", "reason", "lease", "wait"],
    repeated: ["resource"] },
  // Neither is required on its own, because either one names the claim: an id
  // is precise, and a resource is what the caller typed to take it in the first
  // place. Requiring the id meant a round trip through `acc status --json` to
  // look up something the caller never chose.
  release: { required: [],
    optional: ["session", "generation", "authority", "reason"],
    repeated: ["claim", "resource"], flags: ["all"] },
  message: { required: ["subject", "body"],
    optional: ["session", "generation", "type", "obligation", "client-message-id"],
    repeated: ["to", "supersedes", "withdraws"] },
  inbox: { required: [], optional: ["session", "generation", "message", "cursor", "limit", "wait"] },
  reply: { required: ["message", "body"],
    optional: ["session", "generation", "subject", "client-message-id"] },
  // Asking another agent to do something as a message with a reply obligation.
  request: { required: ["to", "title"],
    optional: ["session", "generation", "detail", "client-message-id"] },
  ack: { required: ["message"], optional: ["session", "generation"] },
  // Only the sender's own question or request, and only while someone still owes an answer.
  withdraw: { required: ["message", "reason"],
    optional: ["session", "generation", "client-message-id"] },
  finish: { required: ["goal"], optional: ["session", "generation", "status", "to",
    "client-message-id"],
    repeated: ["completed", "remaining", "blocker"] },
  status: { required: [], optional: ["session", "generation", "participant"], flags: ["all"] },
  doctor: { required: [], optional: ["home"], flags: ["repair", "migrate-store"] },
  // `--apply` rather than `--dry-run`: this is the one command that takes
  // records out of the store, so the reporting run is what happens by
  // default and meaning it is what has to be said out loud.
  // No `--session`: this acts on the workspace, not as a participant in it, so
  // a session id would be a credential nothing reads.
  prune: { required: [], optional: ["before"], repeated: ["class"], flags: ["apply"] },
  // The one command with a subcommand. Kept as an explicit list rather than a
  // free positional: `acc config delete` should fail at the parser, not deep
  // inside a handler that has already decided what to do.
  config: { required: [], optional: [], subcommands: ["init", "validate"],
    subcommandOptions: { init: { flags: ["yes", "force"] }, validate: { flags: [] } } },
  // `on` and `off` are a person's choice for this workspace: it lets ACC hold a session's turn open.
  // `ready` is a session's own word about its branch, so it takes that session's pair.
  landing: { required: [], optional: [], subcommands: ["on", "off", "status", "ready"],
    subcommandOptions: { ready: { optional: ["session", "generation", "worktree"] } } },
  // No `--yes`: neither of these ever asked, so the flag agreed to nothing. It
  // was accepted and read by nobody, which is a promise that a confirmation
  // exists to be skipped.
  // `--downgrade` because an older acc first on PATH will otherwise rewire every
  // client to itself, and the only symptom is a guard behaving like the version
  // it came from.
  install: { required: [], optional: ["home", "delivery", "indicator"], repeated: ["adapter"],
    flags: ["dry-run", "downgrade"] },
  // `--dry-run` on both, because the preview was computed for either action and
  // only `install` could ask for it. Removal is the side that reaches into a
  // client's configuration - including a client that has left the machine.
  uninstall: { required: [], optional: ["home"], repeated: ["adapter"], flags: ["dry-run"] },
  // Asking npm whether there is a newer ACC. The one command that touches the
  // network, and never on the hook path.
  update: { required: [], optional: ["auto", "pin"], flags: ["check", "apply", "yes"] },
  // The two things a person types first after installing from a registry. The
  // CLI answered neither: `acc --version` and `acc --help` were both "unknown
  // command", and `acc` on its own asked for a command without naming one.
  help: { required: [], optional: [] },
  version: { required: [], optional: [] },
});

// Leading aliases select a command. Command-local help is recognized while
// consuming options below, never by searching inside their values.
const ALIASES = Object.freeze({ "--help": "help", "-h": "help",
  "--version": "version", "-v": "version", "-V": "version" });

const GLOBAL = GLOBAL_OPTIONS;

function usage(message, details = {}) {
  throw new AccError(EXIT.USAGE, message, details);
}

const camel = name => name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());

export function commandSpec(name, subcommand) {
  const spec = COMMANDS[name];
  return { ...spec, ...spec.subcommandOptions?.[subcommand] };
}

export function parseArgs(argv) {
  if (!Array.isArray(argv) || argv.length === 0) {
    usage("a command is required - `acc help` lists them");
  }
  const { command: first, leading, rest, error } = commandPrefix(argv);
  if (error !== undefined) usage(error);
  if (first === undefined) usage("a command is required - `acc help` lists them");
  let command = Object.hasOwn(ALIASES, first) ? ALIASES[first] : first;
  let helpRequested = false;
  if (command === "help" && rest[0] !== undefined && !rest[0].startsWith("-")) {
    command = rest.shift();
    helpRequested = true;
  }
  let spec = COMMANDS[command];
  if (!Object.hasOwn(COMMANDS, command)) {
    usage(`unknown command: ${command} - \`acc help\` lists them`, { command });
  }

  let tokens = rest;
  let subcommand;
  if (spec.subcommands !== undefined) {
    if (rest[0] !== undefined && !rest[0].startsWith("-")) {
      [subcommand, ...tokens] = rest;
    }
    if (subcommand !== undefined && !spec.subcommands.includes(subcommand)) {
      usage(`${command} requires one of: ${spec.subcommands.join(", ")}`,
        { command, subcommand: subcommand ?? null });
    }
  }
  spec = commandSpec(command, subcommand);
  tokens = [...leading, ...tokens];

  const repeated = new Set(spec.repeated ?? []);
  const flags = new Set([...(spec.flags ?? []), "json"]);
  const known = new Set([...(spec.required ?? []), ...(spec.optional ?? []),
    ...repeated, ...(spec.flags ?? []), ...GLOBAL]);
  const options = {};

  // Free-text values legitimately start with "--": a message body carrying a
  // diff begins "--- a/file", and agents exchanging evidence is the point of
  // this tool. So a following token is only treated as a missing value when it
  // names a real option of this command, which still catches the actual typo
  // (--subject --body x). --name=value is the unambiguous form for the rest.
  const looksLikeOption = value => typeof value === "string" && value.startsWith("--")
    && known.has(value.slice(2).split("=", 1)[0]);

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    // A preceding value-taking option has already consumed its value. In
    // particular, `--body --help` still sends the literal text "--help".
    if (token === "--help" || token === "-h") {
      helpRequested = true;
      continue;
    }
    if (!token.startsWith("--") || token.length === 2) usage(`unexpected argument: ${token}`);
    const separator = token.indexOf("=");
    const name = separator === -1 ? token.slice(2) : token.slice(2, separator);
    const inline = separator === -1 ? undefined : token.slice(separator + 1);
    if (!known.has(name)) usage(`unknown option for ${command}: --${name}`, { command, name });
    const key = camel(name);

    if (flags.has(name)) {
      if (inline !== undefined) usage(`option --${name} does not take a value`);
      if (Object.hasOwn(options, key)) usage(`option --${name} may be used only once`);
      options[key] = true;
      continue;
    }

    let value = inline;
    if (value === undefined) {
      const next = tokens[index + 1];
      if (next === undefined || looksLikeOption(next)) {
        usage(`option --${name} requires a value`);
      }
      value = next;
      index += 1;
    }
    if (value === "") usage(`option --${name} requires a value`);
    if (repeated.has(name)) (options[key] ??= []).push(value);
    else if (Object.hasOwn(options, key)) usage(`option --${name} may be used only once`);
    else options[key] = value;
  }

  if (helpRequested) {
    return { command: "help", options: { helpCommand: command,
      ...(subcommand === undefined ? {} : { subcommand }),
      ...(options.json === true ? { json: true } : {}) } };
  }
  if (spec.subcommands !== undefined && subcommand === undefined) {
    usage(`${command} requires one of: ${spec.subcommands.join(", ")}`,
      { command, subcommand: null });
  }
  for (const name of spec.required ?? []) {
    if (!Object.hasOwn(options, camel(name))) {
      usage(`${command} requires --${name}`, { command, option: name });
    }
  }
  if (command === "doctor" && options.repair && options.migrateStore) {
    usage("doctor --repair and --migrate-store are separate operations");
  }
  return { command, options: subcommand === undefined ? options : { ...options, subcommand } };
}

export function positiveNumber(value, name) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    usage(`--${name} must be a positive number`, { value });
  }
  return parsed;
}

// Six hundred seconds is the longest a Claude Code shell command may run.
const MAX_WAIT_SECONDS = 600;

/** The milliseconds of a `--wait <seconds>`. */
export function waitMilliseconds(value) {
  const seconds = Number(value);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_WAIT_SECONDS) {
    throw new AccError(EXIT.USAGE, `--wait must be a whole number of seconds from 1 to ${MAX_WAIT_SECONDS}`);
  }
  return seconds * 1000;
}
