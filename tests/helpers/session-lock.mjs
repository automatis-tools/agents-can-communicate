// What a hook that waits for a session's lock leaves on disk while it waits.
import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const missing = error => { if (error.code === "ENOENT") return []; throw error; };

// A writer prepares a candidate directory, and renames it to the lock when it gets
// the lock. One that stays a candidate belongs to a writer that waits.
async function candidates(dataHome, sessionId) {
  const workspaces = path.join(dataHome, "acc", "workspaces");
  const key = createHash("sha256").update(sessionId).digest("hex");
  const found = await Promise.all((await readdir(workspaces).catch(missing)).map(workspace =>
    readdir(path.join(workspaces, workspace, "lifecycle-locks", key)).catch(missing)));
  return found.flat().filter(name => name.startsWith("writer.candidate-")).length;
}

/**
 * Resolves when `waiters` hooks wait for the lock that another one holds. `passed`
 * settles when one of them went on without the lock: this then rejects.
 */
export async function queuedForSession(dataHome, sessionId, { waiters = 1, passed }) {
  let without = null;
  const note = result => { without = { result }; };
  passed.then(note, note);
  while (await candidates(dataHome, sessionId) < waiters) {
    if (without !== null) {
      throw new Error("a hook did not wait for the session lock: "
        + (without.result?.reason ?? without.result?.message ?? "it went on"));
    }
    await delay(5);
  }
}

/** Resolves when no hook waits for the session's lock any more. */
export async function nobodyQueued(dataHome, sessionId) {
  while (await candidates(dataHome, sessionId) > 0) await delay(5);
}
