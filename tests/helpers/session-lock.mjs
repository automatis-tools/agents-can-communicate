// What hooks leave on disk while they hold a lock, or wait for a session's.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { renameReplacing } from "../../packages/storage-filesystem/src/portable-fs.mjs";
import { AHEAD_MS } from "./slow-clock.mjs";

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

/**
 * Dates the locks of process `pid` later than now. Any lock a minute old is taken back
 * for its age, and a hook on the slow clock waits for longer than that: it would go on
 * even if it could not tell that the owner is dead. Call this while the owner lives,
 * for after that a waiting hook can already hold the lock.
 */
export async function keepFromAging(dataHome, pid) {
  const workspaces = path.join(dataHome, "acc", "workspaces");
  let kept = 0;
  for (const name of await readdir(workspaces, { recursive: true })) {
    if (path.basename(name) !== "owner.json" || path.basename(path.dirname(name)) !== "writer.lock") continue;
    const file = path.join(workspaces, name);
    const owner = JSON.parse(await readFile(file, "utf8"));
    if (owner.pid !== pid) continue;
    const dated = path.join(dataHome, `owner-${pid}.json`);
    await writeFile(dated, JSON.stringify({ ...owner,
      acquiredAt: new Date(Date.now() + AHEAD_MS).toISOString() }));
    await renameReplacing(dated, file);
    kept += 1;
  }
  assert.ok(kept > 0, `process ${pid} holds no lock`);
}
