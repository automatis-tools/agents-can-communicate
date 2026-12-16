import path from "node:path";

import { pathOf, resolveExecutable, runExecutable } from "@agents-can-communicate/adapter-sdk";

/**
 * Git exports GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE and friends into the
 * environment of everything it runs, hooks included. Inheriting them makes a
 * probe describe whichever repository invoked us rather than the workspace at
 * `cwd` - which, during the reconciliation, is exactly how a test suite running
 * under a pre-push hook mutated the repository it was meant to be testing.
 * ACC adapters are hook-driven by design, so the default probe strips them.
 */
export function hermeticEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith("GIT_")));
}

/**
 * Windows looks for a bare program name in the working directory before PATH,
 * and a probe works in the directory it describes. Without this, a git.exe in a
 * checkout would run in place of the installed Git. Only absolute PATH entries
 * count, because a relative one can name the checkout again.
 */
export async function installedGit({ platform = process.platform, env = process.env, exists } = {}) {
  if (platform !== "win32") return "git";
  const pathEnv = pathOf(env).split(";").filter(directory => path.win32.isAbsolute(directory)).join(";");
  const file = await resolveExecutable("git", { pathEnv, platform, ...(exists ? { exists } : {}) });
  if (file === null) throw Object.assign(new Error("git is not on PATH"), { code: "ENOENT" });
  return file;
}

export function createGitProbe({ run, deadlineAt } = {}) {
  let installed;
  const exec = async (cwd, args) => {
    const remaining = deadlineAt === undefined ? 0 : deadlineAt - Date.now();
    if (deadlineAt !== undefined && remaining <= 0) throw new Error("Git probe deadline expired");
    if (run !== undefined) return run(cwd, args);
    installed ??= installedGit();
    // A detached hook has no console, and git would open one on Windows.
    return (await runExecutable(await installed, args, { cwd, env: hermeticEnv(), timeout: remaining,
      killSignal: "SIGKILL", windowsHide: true })).stdout.trim();
  };

  return async function gitProbe({ cwd }) {
    const commonDir = await exec(cwd, ["rev-parse", "--path-format=absolute",
      "--git-common-dir"]);
    if (typeof commonDir !== "string" || commonDir.length === 0) return null;
    const worktreeRoot = await exec(cwd, ["rev-parse", "--show-toplevel"]);
    // A detached head or an unborn branch is normal, not an error: enrichment
    // reports what exists and leaves the rest null.
    const branch = await exec(cwd, ["branch", "--show-current"]).catch(() => "");
    const head = await exec(cwd, ["rev-parse", "HEAD"]).catch(() => "");
    const remote = await exec(cwd, ["remote", "get-url", "origin"]).catch(() => "");
    return {
      commonDir: path.resolve(cwd, commonDir),
      worktreeRoot: path.resolve(cwd, worktreeRoot),
      branch: branch.length > 0 ? branch : null,
      head: head.length > 0 ? head : null,
      remote: remote.length > 0 ? remote : null,
    };
  };
}
