import { lstat, realpath } from "node:fs/promises";
import path from "node:path";

import { runExecutable } from "@agents-can-communicate/adapter-sdk";
import { hermeticEnv, installedGit } from "@agents-can-communicate/cli/hook-support";

// What landing reads from Git. Every command here only reads: it takes no lock an
// agent's own Git command could meet, writes no object and fetches nothing.

// More changed files than this is a tree nobody edited by hand: an unpacked
// archive, a build. It is not compared file by file.
const FILES_COMPARED = 2_000;
const REFLOG_ENTRIES = 500;
const COMMITS_KEPT = 200;
// More common files than this are not looked up one by one in the branch's history.
const FILES_LOOKED_UP = 50;
// The entries HEAD's log gets when somebody writes a commit here. A checkout, a
// reset, a pull and a fast-forward move HEAD to commits made elsewhere.
const WROTE = /^(?:commit\b|cherry-pick\b|revert\b|am\b|(?:pull\b[^(]*|)rebase\b[^(]*\((?:pick|reword|edit|squash|fixup|continue)\))/;

// A repository's own configuration can name programs that reading commands start.
const NO_PROGRAMS = [["core.fsmonitor", "false"], ["log.showSignature", "false"]];

/** Git in one directory: its output, or null when Git answers with a failure. */
async function gitIn(cwd, deadlineAt, settings = NO_PROGRAMS) {
  const file = await installedGit();
  const env = { ...hermeticEnv(), GIT_LITERAL_PATHSPECS: "1", GIT_NO_LAZY_FETCH: "1",
    GIT_CONFIG_COUNT: String(settings.length), ...Object.fromEntries(settings.flatMap(([key, value], index) =>
      [[`GIT_CONFIG_KEY_${index}`, key], [`GIT_CONFIG_VALUE_${index}`, value]])) };
  return async (...args) => {
    const left = deadlineAt - Date.now();
    if (left <= 0) throw new Error("landing deadline expired");
    try {
      return (await runExecutable(file, ["--no-optional-locks", ...args], { cwd, env,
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
  return { git, deadlineAt, head, worktree: await realpath(top), commonDir: await realpath(common),
    branch: line(await git("symbolic-ref", "--quiet", "HEAD")) || null };
}

/**
 * The branches everybody shares: the remote's default one, with its ref, when this
 * clone knows it, or else the usual names that exist here. Null when neither says.
 */
export async function readShared({ git }) {
  const usual = ["main", "master", "trunk"];
  const refs = (line(await git("for-each-ref", "--format=%(refname)%00%(symref)", "refs/remotes/origin/HEAD",
    ...usual.flatMap(name => [`refs/heads/${name}`, `refs/remotes/origin/${name}`]))) ?? "")
    .split("\n").map(entry => entry.split("\0"));
  const ref = refs.find(([, target]) => target)?.[1];
  if (ref) return { ref, names: [ref.replace(/^refs\/remotes\/origin\//, "")] };
  const names = usual.filter(name => refs.some(([found]) => found.endsWith(`/${name}`)));
  return names.length === 0 ? null : { ref: null, names };
}

/** Nobody is asked to commit or merge on a shared branch, or where none is known. */
export const isSharedBranch = (branch, shared) => shared === null
  || shared.names.includes(branch.replace(/^refs\/heads\//, ""));

/** Settings that stop `git status` from running a filter this repository itself configured. */
async function withoutOwnFilters(git) {
  const found = (await git("config", "--null", "--show-scope", "--get-regexp",
    "^filter\\..*\\.(clean|process)$") ?? "").split("\0");
  const own = found.filter((_, index) => ["local", "worktree"].includes(found[index - 1]))
    .map(entry => entry.split("\n")[0].replace(/\.[^.]*$/, ""));
  return [...NO_PROGRAMS, ...[...new Set(own)].flatMap(filter =>
    [[`${filter}.clean`, ""], [`${filter}.process`, ""], [`${filter}.required`, "false"]])];
}

/**
 * Uncommitted files, each with a mark that changes when the file does: what was
 * already there when a turn began is not that turn's work. Null when there are
 * too many to compare.
 */
export async function readUncommitted({ git, worktree, deadlineAt }) {
  const status = await gitIn(worktree, deadlineAt, await withoutOwnFilters(git));
  const files = names(await status("status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all",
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
export async function readOwnCommits({ git, head }, { since, from, shared }) {
  const log = line(await git("log", "-g", `--max-count=${REFLOG_ENTRIES}`, "--date=unix",
    "--format=%H%x1f%gd%x1f%gs", "HEAD"));
  const oldest = Math.floor(Date.parse(since) / 1_000);
  const written = new Set((log ?? "").split("\n").map(entry => entry.split("\x1f"))
    .filter(([, at, what]) => Number(/\{(\d+)\}/.exec(at ?? "")?.[1]) >= oldest && WROTE.test(what ?? ""))
    .map(([commit]) => commit));
  if (written.size === 0) return { commits: [], files: [] };
  const known = [from, shared?.ref].filter(Boolean);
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

/** Whether the branch a commit landed on still has it, and this one does not. */
export async function offersWork({ git, head }, { commit, branch }) {
  const contains = async (wanted, tip) => await git("merge-base", "--is-ancestor", wanted, tip) !== null;
  // A branch rebased, reset or deleted since no longer offers this commit.
  return !await contains(commit, head) && await contains(commit, branch);
}

// One text per changed file, without the line numbers and object ids that differ
// when the same change is made on another base. A binary file keeps its ids.
const changes = patch => (patch ?? "").split(/^(?=diff --git )/m).filter(text => text.startsWith("diff --git "))
  .map(text => text.includes("\n@@ ") ? text.split("\n").filter(row => !/^(?:index |@@ )/.test(row)).join("\n").trimEnd()
    : text.trimEnd());

/**
 * How many of `files` a landed commit changed in a way this branch's history does
 * not hold. A squash or a cherry-pick brings the same change under another commit.
 */
export async function countMissing({ git, head }, commit, files) {
  if (files.length === 0 || files.length > FILES_LOOKED_UP) return files.length;
  const fork = line(await git("merge-base", commit, head));
  if (!fork) return files.length;
  const patch = ["-p", "--full-index", "--no-renames", "--no-color", "--no-ext-diff", "--no-textconv"];
  const theirs = changes(await git("diff", ...patch, fork, commit, "--", ...files));
  const held = new Set(changes(await git("log", "--format=", "--no-merges", ...patch, `${fork}..${head}`, "--", ...files)));
  return theirs.filter(change => !held.has(change)).length;
}
