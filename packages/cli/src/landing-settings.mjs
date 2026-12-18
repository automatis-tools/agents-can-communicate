import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { renameReplacing, withWriterMutex } from "@agents-can-communicate/storage-filesystem";

export const landingDir = root => path.join(root, "landing");
const settingsFile = root => path.join(landingDir(root), "settings.json");

/** A small private JSON file, replaced in one step so a reader never sees half of it. */
export async function writeLandingFile(file, value) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  await renameReplacing(temporary, file);
}

/**
 * The id of the time landing is on, from one `on` to the next `off`; null while it is off.
 * Off unless a person turned it on: a missing or unreadable choice never holds a turn.
 */
export async function readLandingPeriod(root) {
  try {
    const { enabled, period } = JSON.parse(await readFile(settingsFile(root), "utf8"));
    return enabled === true && typeof period === "string" ? period : null;
  } catch { return null; }
}

/**
 * Turning on what is on already changes nothing: the turns that run stay known.
 * One writer at a time, so an `on` never brings back a time that an `off` ended.
 */
export async function writeLandingEnabled(root, enabled) {
  await withWriterMutex({ locks: path.join(landingDir(root), "locks") },
    { root, clock: { now: () => new Date().toISOString() } }, async () => {
      if (enabled && await readLandingPeriod(root) !== null) return;
      await writeLandingFile(settingsFile(root), enabled ? { enabled, period: randomUUID() } : { enabled });
    });
}
