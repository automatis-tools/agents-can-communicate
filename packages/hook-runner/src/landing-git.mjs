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
const WROTE = /^(?:commit\b|cherry-pick\b(?!: fast-forward)|revert\b|am\b|(?:pull\b[^(]*|)rebase\b[^(]*\((?:pick|reword|edit|squash|fixup|continue)\))/;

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

// Only Git's own line end goes: a directory's name can end in a space.
const line = value => value === null ? null : value.replace(/\n$/, "");
const names = value => (value ?? "").split("\0").map(name => name.replace(/^\n/, "")).filter(name => name !== "");

/** The directory at or above `cwd` with a `.git` entry, found without starting Git; null when there is none. */
export async function nearestCheckout(cwd) {
  for (let at = await realpath(cwd); ; at = path.dirname(at)) {
    if (await lstat(path.join(at, ".git")).catch(() => null) !== null) return at;
    if (at === path.dirname(at)) return null;
  }
}

const readHead = async ({ git }) => line(await git("rev-parse", "--verify", "--quiet", "HEAD"));

/** Whether HEAD in this worktree is another commit than `head`: one short command. A removed worktree has no HEAD. */
export const headMoved = async (worktree, head, deadlineAt) => await lstat(worktree).catch(() => null) !== null
  && await readHead({ git: await gitIn(worktree, deadlineAt) }) !== head;

/** Where `cwd` is: its worktree, its repository and its branch. Null outside Git or before a first commit. */
export async function readWorktree(cwd, deadlineAt) {
  const git = await gitIn(cwd, deadlineAt);
  const top = line(await git("rev-parse", "--show-toplevel"));
  if (!top) return null;
  const head = await readHead({ git });
  if (!head) return null;
  const common = line(await git("rev-parse", "--path-format=absolute", "--git-common-dir"));
  if (!common) return null;
  return { git, deadlineAt, head, worktree: await realpath(top), commonDir: await realpath(common),
    branch: line(await git("symbolic-ref", "--quiet", "HEAD")) || null };
}

/**
 * The branches everybody shares: the remote's default one, with its ref, or, where
 * this clone names none, the usual names that exist here. Null when that is unknown.
 */
export async function readShared({ git }) {
  const ref = line(await git("symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"));
  if (ref) {
    // It can name a branch that is gone. What replaced it is not known here.
    return await git("rev-parse", "--verify", "--quiet", ref) === null ? null
      : { ref, names: [ref.replace(/^refs\/remotes\/origin\//, "")] };
  }
  const usual = ["main", "master", "trunk"];
  const refs = (line(await git("for-each-ref", "--format=%(refname)",
    ...usual.flatMap(name => [`refs/heads/${name}`, `refs/remotes/origin/${name}`]))) ?? "").split("\n");
  // A pattern also matches what is below it, such as `main/topic`.
  const names = usual.filter(name => refs.includes(`refs/heads/${name}`) || refs.includes(`refs/remotes/origin/${name}`));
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
export async function readUncommitted({ worktree, deadlineAt }) {
  const status = await gitIn(worktree, deadlineAt, await withoutOwnFilters(await gitIn(worktree, deadlineAt)));
  const files = names(await status("status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all",
    "--ignore-submodules=dirty")).map(entry => entry.slice(3));
  if (files.length > FILES_COMPARED) return null;
  return Object.fromEntries(await Promise.all(files.map(async file => {
    const info = await lstat(path.join(worktree, file)).catch(() => null);
    return [file, info === null ? "gone" : `${info.mtimeMs}:${info.size}`];
  })));
}

/** Files uncommitted now that were not in the same state before. */
export const changedSince = (before, now) => now === null ? []
  : Object.keys(now).filter(file => before[file] !== now[file]);

/** How many entries HEAD's log has in this worktree: those that come later are above this number. */
export const readLogLength = async ({ git }) => Number(line(await git("rev-list", "-g", "--count", "HEAD")) ?? 0);

/**
 * The session's commits on this branch, and the files they changed: `known` ones that
 * are still on it, and those written in this worktree since `before` was noted. A merge
 * counts with the files it resolved, never with everything it brought in.
 */
export async function readOwnCommits({ git, head }, { since, before, known, shared }) {
  // Git drops old entries in time. Then this finds fewer new ones, never an older one.
  const added = Math.min(await readLogLength({ git }) - before.log, REFLOG_ENTRIES);
  const log = added > 0 ? line(await git("log", "-g", `--max-count=${added}`, "--format=%H%x1f%gs", "HEAD")) : null;
  const written = new Set((log ?? "").split("\n").map(entry => entry.split("\x1f"))
    .filter(([, what]) => WROTE.test(what ?? "")).map(([commit]) => commit));
  const list = async (...range) => (line(await git("rev-list", ...range,
    ...(shared?.ref ? ["--not", shared.ref] : []))) ?? "").split("\n");
  const fresh = written.size === 0 ? [] : (await list(head, `^${before.head}`)).filter(commit => written.has(commit));
  const kept = known.length === 0 ? []
    : (await list(`--since=${Math.floor(Date.parse(since) / 1_000)}`, head)).filter(commit => known.includes(commit));
  const commits = [...new Set([...fresh, ...kept])].slice(0, COMMITS_KEPT);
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
 * How many of `files` a landed commit changed in a way the default branch did not
 * take, as far as this branch holds it. A squash brings the same change under another
 * commit, and then the branch it came from is over. Anything else still has to merge:
 * a cherry-pick leaves the peer's branch open, and the two can still conflict.
 */
export async function countMissing({ git, head }, commit, files, shared) {
  if (!shared?.ref || files.length === 0 || files.length > FILES_LOOKED_UP) return files.length;
  const fork = line(await git("merge-base", commit, head));
  const base = line(await git("merge-base", shared.ref, head));
  if (!fork || !base) return files.length;
  const patch = ["-p", "--full-index", "--no-renames", "--no-color", "--no-ext-diff", "--no-textconv",
    "--submodule=short"];
  const theirs = changes(await git("diff", ...patch, fork, commit, "--", ...files));
  const taken = new Set(changes(await git("log", "--format=", "--no-merges", ...patch, `${fork}..${base}`, "--", ...files)));
  return theirs.filter(change => !taken.has(change)).length;
}
