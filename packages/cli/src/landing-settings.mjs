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
 * On until someone turns it off: the sessions decide what to do with what it tells them. A choice
 * that cannot be read is no choice to turn it on, so it never holds a turn.
 */
export async function readLandingPeriod(root) {
  let text;
  try { text = await readFile(settingsFile(root), "utf8"); } catch (error) {
    return error?.code === "ENOENT" ? DEFAULT_PERIOD : null;
  }
  try {
    const { enabled, period } = JSON.parse(text);
    return enabled === true && typeof period === "string" ? period : null;
  } catch { return null; }
}
/** The time landing is on before anyone has turned it off. */
const DEFAULT_PERIOD = "default";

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
