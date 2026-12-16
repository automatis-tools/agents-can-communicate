import { lstat, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { loadSessionBinding } from "@agents-can-communicate/adapter-sdk";
import { createGitProbe } from "@agents-can-communicate/cli/git-probe";
import { discoverWorkspace } from "@agents-can-communicate/cli/workspace-discovery";

export async function exists(file) {
  try { await lstat(file); return true; }
  catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

const workspacesRoot = dataHome => path.join(dataHome, "acc", "workspaces");
const piBinding = (runtimeDir, sessionId) =>
  loadSessionBinding({ runtimeDir, harnessSessionId: `native:pi:${sessionId}` });

// Only a binding created by native registration establishes Pi provenance
// across workspaces. Ordinary participant names and MCP bindings are reusable.
export async function hasLegacyPiBinding(dataHome, sessionId) {
  const root = workspacesRoot(dataHome);
  const entries = await readdir(root, { withFileTypes: true }).catch(error => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const entry of entries) {
    const runtimeDir = path.join(root, entry.name);
    if (!entry.isDirectory()) {
      if (!entry.isSymbolicLink()) continue;
      const target = await stat(runtimeDir).catch(error => {
        if (["ENOENT", "ENOTDIR", "ELOOP"].includes(error.code)) return null;
        throw error;
      });
      if (!target?.isDirectory()) continue;
    }
    if (await piBinding(runtimeDir, sessionId)) return true;
  }
  return false;
}

export async function workspaceIdOf(cwd) {
  return (await discoverWorkspace({ cwd, env: process.env, gitProbe: createGitProbe() })).id;
}

export const hasNativeBinding = async ({ dataHome, sessionId, workspaceId }) =>
  await piBinding(path.join(workspacesRoot(dataHome), workspaceId), sessionId) !== null;

// Older Pi versions used a generic MCP address. Its provenance cannot be
// inferred from disk, so keep such an inbox separate from a launch that cannot
// show its own record of this workspace, until the operator recovers the owner.
export async function hasLocalInbox({ dataHome, sessionId, workspaceId }) {
  const runtimeDir = path.join(workspacesRoot(dataHome), workspaceId);
  const participantId = `pi-${sessionId}`;
  return await exists(path.join(runtimeDir, "state", "participant", `${participantId}.json`))
    || await exists(path.join(runtimeDir, "ephemeral", "participant", `${participantId}.json`))
    || await loadSessionBinding({ runtimeDir, harnessSessionId: `mcp:${participantId}:${workspaceId}` }) !== null;
}
