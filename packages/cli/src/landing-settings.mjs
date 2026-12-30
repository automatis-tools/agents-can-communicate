import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { renameReplacing, withWriterMutex } from "@agents-can-communicate/storage-filesystem";

export const landingDir = root => path.join(root, "landing");
const settingsFile = root => path.join(landingDir(root), "settings.json");

export const landingStateFile = root => path.join(landingDir(root), "state.json");

/** What the sessions noted for landing, as it is written; null where nothing is, or nothing that can be read. */
export async function readLandingState(root) {
  try { return JSON.parse(await readFile(landingStateFile(root), "utf8")); } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
}

/** A small private JSON file, replaced in one step so a reader never sees half of it. */
export async function writeLandingFile(file, value) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  await renameReplacing(temporary, file);
}

/**
 * The id of the time landing is on, from its start to the next `off`; null while it is off, and while
 * no time has started yet. A choice that cannot be read is no choice to turn it on: it holds no turn.
 */
export async function readLandingPeriod(root) {
  const choice = await readChoice(root);
  return choice === UNCHOSEN ? null : choice;
}

/**
 * For a hook: the time landing is on. Landing is on until someone turns it off, and the sessions
 * decide what to do with what it tells them. Where nothing is written yet, the first hook starts a
 * time with an id of its own, kept in the file, so no turn of an earlier time is taken for this one.
 */
export async function enterLandingPeriod(root, { deadlineAt } = {}) {
  const choice = await readChoice(root);
  if (choice !== UNCHOSEN) return choice;
  // Under the lock again: an `off` written meanwhile is a choice, and only `on` replaces it.
  await withLandingWriter(root, async () => {
    if (await readChoice(root) === UNCHOSEN) await writeLandingFile(settingsFile(root), { enabled: true, period: randomUUID() });
  }, { deadlineAt });
  return readLandingPeriod(root);
}

/** Whether landing is on, also where nobody has chosen yet. */
export const isLandingOn = async root => await readChoice(root) !== null;

const UNCHOSEN = Symbol("nothing written");
async function readChoice(root) {
  let text;
  try { text = await readFile(settingsFile(root), "utf8"); } catch (error) {
    return error?.code === "ENOENT" ? UNCHOSEN : null;
  }
  try {
    const { enabled, period } = JSON.parse(text);
    return enabled === true && typeof period === "string" ? period : null;
  } catch { return null; }
}

/**
 * Turning on what is on already changes nothing: the turns that run stay known.
 * One writer at a time, so an `on` never brings back a time that an `off` ended.
 */
export async function writeLandingEnabled(root, enabled) {
  await withLandingWriter(root, async () => {
    if (enabled && await readLandingPeriod(root) !== null) return;
    await writeLandingFile(settingsFile(root), enabled ? { enabled, period: randomUUID() } : { enabled });
  });
}

/** One writer at a time for landing's choice and its state: a decision never races an `off`. */
export const withLandingWriter = (root, work, { clock = { now: () => new Date().toISOString() }, deadlineAt } = {}) =>
  withWriterMutex({ locks: path.join(landingDir(root), "locks") }, { root, clock, deadlineAt }, work);
