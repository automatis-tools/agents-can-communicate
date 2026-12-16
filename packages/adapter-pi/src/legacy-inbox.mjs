import { lstat } from "node:fs/promises";
import path from "node:path";
import { loadSessionBinding } from "@agents-can-communicate/adapter-sdk";

export async function exists(file) {
  try { await lstat(file); return true; }
  catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

// Whether this workspace already has anything at the Pi address. None of these
// records says which session file it belongs to, so none of them proves an owner.
export async function hasLocalInbox({ dataHome, sessionId, workspaceId }) {
  const runtimeDir = path.join(dataHome, "acc", "workspaces", workspaceId);
  const participantId = `pi-${sessionId}`;
  const bound = harnessSessionId => loadSessionBinding({ runtimeDir, harnessSessionId });
  return await exists(path.join(runtimeDir, "state", "participant", `${participantId}.json`))
    || await exists(path.join(runtimeDir, "ephemeral", "participant", `${participantId}.json`))
    || await bound(`native:pi:${sessionId}`) !== null
    || await bound(`mcp:${participantId}:${workspaceId}`) !== null;
}
