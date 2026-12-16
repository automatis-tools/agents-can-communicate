import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { withWriterMutex } from "@agents-can-communicate/storage-filesystem";

// Binding ownership spans load, resume/open/close, and publication. The store's
// writer lock protects each record, but cannot protect this whole hook sequence.
// Use the same crash-safe mutex in a separate directory to avoid nested locks.
export function withSessionLifecycle({ root, sessionId, clock, deadlineAt }, operation) {
  const key = createHash("sha256").update(String(sessionId)).digest("hex");
  return withWriterMutex({ locks: path.join(root, "lifecycle-locks", key) },
    { root, clock, deadlineAt }, operation);
}

const retiredOwnersDir = root => path.join(root, "retired-native-owners");
const retiredOwnerName = ({ sessionId, instance }) =>
  createHash("sha256").update(JSON.stringify([sessionId, instance])).digest("hex");
const retiredOwnerFile = owner => path.join(retiredOwnersDir(owner.root), retiredOwnerName(owner));

export async function isNativeOwnerRetired(owner) {
  try { await lstat(retiredOwnerFile(owner)); return true; }
  catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

/** The same answer for any number of launches of one session, from one listing. */
export async function retiredNativeOwners({ root, sessionId }) {
  const names = new Set(await readdir(retiredOwnersDir(root)).catch(error => {
    if (error.code === "ENOENT") return [];
    throw error;
  }));
  return instance => names.has(retiredOwnerName({ sessionId, instance }));
}

// The marker belongs to the lifecycle key, so it survives further session
// generations. Its presence is sufficient even if publication was interrupted.
export async function retireNativeOwner(owner) {
  const file = retiredOwnerFile(owner);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  try { await writeFile(file, "", { flag: "wx", mode: 0o600, flush: true }); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
}
