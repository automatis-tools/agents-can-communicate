import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { renameReplacing } from "@agents-can-communicate/storage-filesystem";

export const landingDir = root => path.join(root, "landing");
const settingsFile = root => path.join(landingDir(root), "settings.json");

/** A small private JSON file, replaced in one step so a reader never sees half of it. */
export async function writeLandingFile(file, value) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  await renameReplacing(temporary, file);
}

/** Off unless a person turned it on: a missing or unreadable choice never holds a turn. */
export async function readLandingEnabled(root) {
  try { return JSON.parse(await readFile(settingsFile(root), "utf8")).enabled === true; }
  catch { return false; }
}

export const writeLandingEnabled = (root, enabled) =>
  writeLandingFile(settingsFile(root), { enabled });
