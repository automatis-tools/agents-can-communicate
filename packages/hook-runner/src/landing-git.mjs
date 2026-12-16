import { lstat, realpath } from "node:fs/promises";
import path from "node:path";

import { runExecutable } from "@agents-can-communicate/adapter-sdk";
import { hermeticEnv, installedGit } from "@agents-can-communicate/cli/hook-support";

// What landing reads from Git. Every command here only reads, and takes no lock
// an agent's own Git command could meet.

// More changed files than this is a tree nobody edited by hand: an unpacked
// archive, a build. It is not compared file by file.
const FILES_COMPARED = 2_000;
const REFLOG_ENTRIES = 500;
const COMMITS_KEPT = 200;
// The entries HEAD's log gets when somebody writes a commit here. A checkout, a
// reset, a pull and a fast-forward move HEAD to commits made elsewhere.
const WROTE = /^(?:commit\b|cherry-pick\b|revert\b|am\b|(?:pull\b[^(]*|)rebase\b[^(]*\((?:pick|reword|edit|squash|fixup|continue)\))/;

/** Git in one directory: its output, or null when Git answers with a failure. */
async function gitIn(cwd, deadlineAt) {
  const file = await installedGit();
  return async (...args) => {
    const left = deadlineAt - Date.now();
    if (left <= 0) throw new Error("landing deadline expired");
    try {
      return (await runExecutable(file, ["--no-optional-locks", ...args], { cwd, env: hermeticEnv(),
        timeout: left, killSignal: "SIGKILL", windowsHide: true, maxBuffer: 32 * 1024 * 1024 })).stdout;
    } catch (error) {
      // A number is Git's own exit code. Anything else is a timeout or a failed start.
      if (Number.isInteger(error.code)) return null;
      throw error;
    }
  };
}

const line = value => value === null ? null : value.trim();
const names = value => (value ?? "").split("\0").map(name => name.replace(/^\n/, "")).filter(name => name !== "");

/** Where `cwd` is: its worktree, its repository and its branch. Null outside Git or before a first commit. */
export async function readWorktree(cwd, deadlineAt) {
  const git = await gitIn(cwd, deadlineAt);
  const top = line(await git("rev-parse", "--show-toplevel"));
  const head = line(await git("rev-parse", "--verify", "--quiet", "HEAD"));
  const common = line(await git("rev-parse", "--path-format=absolute", "--git-common-dir"));
  if (!top || !head || !common) return null;
  return { git, head, worktree: await realpath(path.resolve(top)), commonDir: await realpath(path.resolve(common)),
    branch: line(await git("symbolic-ref", "--quiet", "HEAD")) || null };
}

/** The remote's default branch, when this clone knows it. */
export async function readUpstream({ git }) {
  const ref = line(await git("symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"));
  return ref ? { ref, name: ref.replace(/^refs\/remotes\/origin\//, "") } : null;
}

/** Nobody is asked to commit or merge on the branch everybody shares. */
export function isSharedBranch(branch, upstream) {
  const name = branch.replace(/^refs\/heads\//, "");
  return upstream === null ? ["main", "master", "trunk"].includes(name) : name === upstream.name;
}

/**
 * Uncommitted files, each with a mark that changes when the file does: what was
 * already there when a turn began is not that turn's work. Null when there are
 * too many to compare.
 */
export async function readUncommitted({ git, worktree }) {
  const files = names(await git("status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all",
    "--ignore-submodules=dirty")).map(entry => entry.slice(3));
  if (files.length > FILES_COMPARED) return null;
  return Object.fromEntries(await Promise.all(files.map(async file => {
    const info = await lstat(path.join(worktree, file)).catch(() => null);
    return [file, info === null ? "gone" : `${info.mtimeMs}:${info.size}`];
  })));
}

/** Files uncommitted now that were not in the same state before. */
export const changedSince = (before, now) => before === null || before === undefined || now === null ? []
  : Object.keys(now).filter(file => before[file] !== now[file]);

/**
 * The commits on this branch that were written in this worktree since `since`,
 * and the files they changed. A merge counts with the files it resolved, never
 * with everything it brought in.
 */
export async function readOwnCommits({ git, head }, { since, from, upstream }) {
  const log = line(await git("log", "-g", `--max-count=${REFLOG_ENTRIES}`, "--date=unix",
    "--format=%H%x1f%gd%x1f%gs", "HEAD"));
  const oldest = Math.floor(Date.parse(since) / 1_000);
  const written = new Set((log ?? "").split("\n").map(entry => entry.split("\x1f"))
    .filter(([, at, what]) => Number(/\{(\d+)\}/.exec(at ?? "")?.[1]) >= oldest && WROTE.test(what ?? ""))
    .map(([commit]) => commit));
  if (written.size === 0) return { commits: [], files: [] };
  const known = [from, upstream?.ref].filter(Boolean);
  const reachable = line(await git("rev-list", `--since=${oldest}`, head, ...(known.length === 0 ? [] : ["--not", ...known])));
  const commits = (reachable ?? "").split("\n").filter(commit => written.has(commit)).slice(0, COMMITS_KEPT);
  return { commits, files: await filesOf(git, commits) };
}

async function filesOf(git, commits) {
  if (commits.length === 0) return [];
  return [...new Set(names(await git("show", "--format=", "--name-only", "-z", "--no-renames",
    "--no-ext-diff", "--cc", ...commits)))];
}

/** The files changed by those of `commits` that `tip` has and `other` lacks. */
export async function filesMissingFrom({ git }, commits, tip, other) {
  const lacking = new Set((line(await git("rev-list", tip, "--not", other)) ?? "").split("\n"));
  return filesOf(git, commits.filter(commit => lacking.has(commit)));
}

/** Whether this worktree was added at or after `since`: HEAD's log starts with the checkout that made it. */
export async function isNewWorktree({ git }, since) {
  const log = line(await git("log", "-g", "--date=unix", "--format=%gd", "HEAD"));
  const first = Number(/\{(\d+)\}$/.exec(log ?? "")?.[1]);
  return first >= Math.floor(Date.parse(since) / 1_000);
}

/** Whether a landed commit still has something to give this branch. */
export async function offersWork({ git, head }, { commit, branch }, upstream) {
  const contains = async (wanted, tip) => await git("merge-base", "--is-ancestor", wanted, tip) !== null;
  if (await contains(commit, head)) return false;
  // A branch rebased, reset or deleted since no longer offers this commit.
  if (!await contains(commit, branch)) return false;
  if (upstream === null) return true;
  // Merged by squash: the default branch holds the work under another commit,
  // and this branch gets it from there.
  const tree = line(await git("rev-parse", "--verify", "--quiet", `${upstream.ref}^{tree}`));
  const merged = line(await git("merge-tree", "--write-tree", upstream.ref, commit));
  return tree === null || merged !== tree;
}
