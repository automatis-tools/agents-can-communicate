// The source tree's hook, started as a client starts it: the adapter (and the
// event, for a client that names it) as arguments, the payload on stdin.
//
// `sourceHook` runs it on a clock a loaded machine cannot run out. It also refuses a
// hook that failed open: such a hook exits 0 and prints nothing, which reads the
// same as "allowed" or "nothing to report".
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

import { SLOW_HOOK_CLOCK } from "./slow-clock.mjs";

const run = promisify(execFile);
const HOOK = path.resolve(import.meta.dirname, "..", "..", "bin", "acc-hook.mjs");

function start(nodeArgs, args, payload, options) {
  const child = run(process.execPath, [...nodeArgs, HOOK, ...args], options);
  child.child.stdin.end(JSON.stringify(payload));
  return child;
}

/**
 * The entry point as a client starts it, on its real five seconds. Only for a test
 * whose assertion also holds for a hook that ran out of them.
 */
export const unmodifiedHook = (args, payload, options) => start([], args, payload, options);

/** Resolves to the streams of a hook that did its work; rejects on any other exit. */
export async function sourceHook(args, payload, options) {
  const { stdout, stderr } = await start(["--import", SLOW_HOOK_CLOCK], args, payload, options);
  if (stderr.includes("coordination unavailable")) {
    throw Object.assign(new Error(`${args.join(" ")} ${payload.hook_event_name} failed open `
      + `(exit 0; stderr: ${stderr.trim().slice(0, 300)})`), { code: 0, stdout, stderr });
  }
  return { stdout, stderr };
}

/** What Codex is told about a write: exit 2 refuses it, and no other failure does. */
export const codexDecision = (payload, options) => sourceHook(["codex"], payload, options).then(
  () => ({ decision: "allow", exitCode: 0 }),
  error => {
    if (error.code !== 2) throw error;
    return { decision: "deny", exitCode: 2, stderr: error.stderr };
  });
