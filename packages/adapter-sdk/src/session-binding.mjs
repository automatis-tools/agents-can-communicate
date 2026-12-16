import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { AccError, EXIT, assertPortableId } from "@agents-can-communicate/protocol";

const SCHEMA_VERSION = 1;

// Harness session ids are foreign input of unknown shape. Hashing them makes
// the filename safe by construction rather than by sanitising, so no id can
// select which file is written.
const fileFor = (runtimeDir, harnessSessionId) => path.join(runtimeDir, "bindings",
  `${createHash("sha256").update(String(harnessSessionId)).digest("hex").slice(0, 32)}.json`);

/**
 * Hook executables are ephemeral: the process that attaches is gone by the time
 * the next hook fires. The binding is what lets a later hook heartbeat and
 * detach the exact generation instead of opening a second session.
 *
 * It lives in the runtime directory, never the project, and carries identity
 * plus the exact client facts observed at attach time - no prompt, transcript,
 * or harness state.
 */
const isPid = value => Number.isInteger(value) && value > 0;

function assertIdentity(record, harnessSessionId) {
  if (record?.schemaVersion !== SCHEMA_VERSION) {
    throw new AccError(EXIT.DATA, "unknown session binding schemaVersion",
      { schemaVersion: record?.schemaVersion });
  }
  assertPortableId(record.accSessionId, "binding session id");
  assertPortableId(record.generation, "binding generation");
  if (typeof record.harnessSessionId !== "string" || record.harnessSessionId === ""
    || harnessSessionId !== undefined && record.harnessSessionId !== harnessSessionId) {
    throw new AccError(EXIT.DATA, "session binding names a different or invalid harness session", {});
  }
}

function assertBindingDeadline(deadlineAt) {
  if (deadlineAt !== undefined && Date.now() >= deadlineAt) {
    throw new AccError(EXIT.CONFLICT, "hook deadline expired before binding publication", {});
  }
}

const isInstance = value => typeof value === "string" && /^[A-Za-z0-9._-]{1,160}$/.test(value);

// The finished session a provisional binding is about to replace. Until the new
// session is in the store, its own launch can still retry its finish.
function priorOf(value) {
  if (value?.accSessionId === undefined) return undefined;
  assertPortableId(value.accSessionId, "prior binding session id");
  assertPortableId(value.generation, "prior binding generation");
  return { accSessionId: value.accSessionId, generation: value.generation,
    ...(isPid(value.clientPid) ? { clientPid: value.clientPid } : {}),
    ...(isInstance(value.clientInstance) ? { clientInstance: value.clientInstance } : {}) };
}

export async function storeSessionBinding({ runtimeDir, harnessSessionId, accSessionId,
  generation, clientVersion, clientName, platform, clientPid, clientInstance, prior, deadlineAt, storeVersion,
  runtimeRoot }) {
  assertBindingDeadline(deadlineAt);
  const file = fileFor(runtimeDir, harnessSessionId);
  const record = { schemaVersion: SCHEMA_VERSION, harnessSessionId, accSessionId, generation };
  assertIdentity(record);
  await mkdir(path.dirname(file), { recursive: true });
  if (typeof clientVersion === "string" && clientVersion !== "") record.clientVersion = clientVersion;
  // The product the session runs in, when it is one of the adapter's variants
  // rather than its own client: its evidence and its version line are its own.
  // A reader that predates the field ignores it.
  if (typeof clientName === "string" && clientName !== "") record.clientName = clientName;
  if (typeof platform === "string" && platform !== "") record.platform = platform;
  // The vendor process this session runs in, resolved once at SessionStart.
  // A native endpoint is matched against it, so a binding without one can
  // still heartbeat and deliver at the next turn but cannot go live until a
  // fresh start resolves the process again.
  if (clientPid !== undefined && clientPid !== null) {
    if (!isPid(clientPid)) {
      throw new AccError(EXIT.USAGE, "session binding clientPid must be a positive integer",
        { clientPid });
    }
    record.clientPid = clientPid;
  }
  if (isInstance(clientInstance)) record.clientInstance = clientInstance;
  if (prior) record.prior = priorOf(prior);
  // Runtime facts, kept separate from `generation`, which names the ACC session
  // generation and must not be overloaded with a runtime identity.
  if (storeVersion !== undefined && storeVersion !== null) {
    if (!Number.isSafeInteger(storeVersion) || storeVersion <= 0) {
      throw new AccError(EXIT.USAGE, "session binding storeVersion must be a positive integer",
        { storeVersion });
    }
    record.storeVersion = storeVersion;
  }
  if (runtimeRoot !== undefined && runtimeRoot !== null) {
    if (typeof runtimeRoot !== "string" || runtimeRoot === "") {
      throw new AccError(EXIT.USAGE, "session binding runtimeRoot must be a non-empty string", {});
    }
    record.runtimeRoot = runtimeRoot;
  }
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  // Replace rather than append: re-attaching supersedes the old generation, and
  // two live bindings for one harness session would be worse than none.
  assertBindingDeadline(deadlineAt);
  await rename(temporary, file);
}

export async function loadSessionBinding({ runtimeDir, harnessSessionId }) {
  const file = fileFor(runtimeDir, harnessSessionId);
  let source;
  try {
    source = await readFile(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  let record;
  try {
    record = JSON.parse(source);
  } catch (error) {
    // Returning null here would make the hook silently open a second session
    // and orphan the first. Failing closed is the honest outcome.
    throw new AccError(EXIT.DATA, "session binding is not valid JSON",
      { file, cause: error.message });
  }
  assertIdentity(record, harnessSessionId);
  const binding = { accSessionId: record.accSessionId, generation: record.generation };
  if (typeof record.clientVersion === "string") binding.clientVersion = record.clientVersion;
  if (typeof record.clientName === "string" && record.clientName !== "") binding.clientName = record.clientName;
  if (typeof record.platform === "string") binding.platform = record.platform;
  if (isPid(record.clientPid)) binding.clientPid = record.clientPid;
  if (isInstance(record.clientInstance)) binding.clientInstance = record.clientInstance;
  if (record.prior) binding.prior = priorOf(record.prior);
  return binding;
}

export async function clearSessionBinding({ runtimeDir, harnessSessionId, deadlineAt }) {
  assertBindingDeadline(deadlineAt);
  await rm(fileFor(runtimeDir, harnessSessionId), { force: true });
}

/**
 * Every binding in this workspace, whole.
 *
 * `loadSessionBinding` answers "which session is *this* harness session", which
 * needs the harness id up front. The CLI has the opposite problem: an agent runs
 * `acc work` from a shell that was never told any id, so the question is which
 * of the live bindings is the one that spawned it.
 *
 * A file that cannot be read is skipped rather than fatal - the caller is trying
 * to identify itself among several, and one unreadable neighbour should not stop
 * it recognising its own.
 */
export async function listSessionBindings({ runtimeDir }) {
  const dir = path.join(runtimeDir, "bindings");
  let names;
  try {
    names = await readdir(dir);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const bindings = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const record = await readFile(path.join(dir, name), "utf8")
      .then(JSON.parse).catch(() => null);
    try { assertIdentity(record); } catch { continue; }
    bindings.push({ harnessSessionId: record.harnessSessionId,
      accSessionId: record.accSessionId, generation: record.generation,
      ...(typeof record.clientVersion === "string"
        ? { clientVersion: record.clientVersion } : {}),
      ...(typeof record.clientName === "string" && record.clientName !== ""
        ? { clientName: record.clientName } : {}),
      ...(typeof record.platform === "string" ? { platform: record.platform } : {}),
      ...(isPid(record.clientPid) ? { clientPid: record.clientPid } : {}) });
  }
  return bindings;
}
