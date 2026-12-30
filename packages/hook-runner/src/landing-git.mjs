import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import path from "node:path";

import { runExecutable } from "@agents-can-communicate/adapter-sdk";
import { hermeticEnv, installedGit } from "@agents-can-communicate/cli/hook-support";

// What landing reads from Git. Every command here only reads: it takes no lock an
// agent's own Git command could meet, writes no object to the repository and fetches nothing.

// More changed files than this is a tree nobody edited by hand: an unpacked
// archive, a build. It is not compared file by file.
const FILES_COMPARED = 2_000;
// The most of a session's commits, or of a branch's, that are kept and looked at.
export const COMMITS_KEPT = 500;
// More common files than this are not looked up one by one in the branch's history.
const FILES_LOOKED_UP = 50;
// Only this goes back to Git as an argument.
export const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
// The entries HEAD's log gets when somebody writes a commit here. A checkout, a
// reset, a pull and a fast-forward move HEAD to commits made elsewhere.
const WROTE = /^(?:commit\b|cherry-pick\b(?!: fast-forward$)|revert\b|am\b|(?:pull\b[^(]*|)rebase\b[^(]*\((?:pick|reword|edit|squash|fixup|continue)\))/;

// A repository's own configuration can name programs that reading commands start, and a file
// that diffs open (which can be a network share).
export const NO_PROGRAMS = [["core.fsmonitor", "false"], ["log.showSignature", "false"], ["diff.orderFile", "/dev/null"]];

/**
 * Git in one directory: its output. A failure is an error, never an empty answer. `ask` gives
 * null where Git says no, which is exit code 1, and `attempt` gives null for every failure.
 */
export async function gitIn(cwd, deadlineAt, settings = NO_PROGRAMS, extra = {}) {
  const file = await installedGit();
  // No transport is allowed, so even a Git that fetches lazily (before 2.44) starts none that a
  // partial clone's configuration names.
  const env = { ...hermeticEnv(), ...extra, GIT_LITERAL_PATHSPECS: "1", GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "",
    GIT_CONFIG_COUNT: String(settings.length), ...Object.fromEntries(settings.flatMap(([key, value], index) =>
      [[`GIT_CONFIG_KEY_${index}`, key], [`GIT_CONFIG_VALUE_${index}`, value]])) };
  const run = async (args, isAnswer) => {
    const left = deadlineAt - Date.now();
    if (left <= 0) throw new Error("landing deadline expired");
    try {
      return (await runExecutable(file, ["--no-optional-locks", ...args], { cwd, env,
        timeout: left, killSignal: "SIGKILL", windowsHide: true, maxBuffer: 32 * 1024 * 1024 })).stdout;
    } catch (error) {
      // A number is Git's own exit code. Anything else is a timeout or a failed start.
      if (Number.isInteger(error.code) && isAnswer(error.code)) return null;
      throw error;
    }
  };
  return Object.assign((...args) => run(args, () => false), { ask: (...args) => run(args, code => code === 1),
    attempt: (...args) => run(args, () => true) });
}

/** Whether this Git can show a merge without fetching what a partial clone left out (2.44 and later). */
export const showsWithoutFetching = async here => await here.git.attempt("--no-lazy-fetch", "version") !== null;

// Only Git's own line end goes: a directory's name can end in a space.
const line = value => value === null ? null : value.replace(/\n$/, "");
const names = value => value.split("\0").filter(name => name !== "");

/** The directory at or above the real directory `dir` with a `.git` entry, found without starting Git; null when there is none. */
export async function nearestCheckout(dir) {
  for (let at = dir; ; at = path.dirname(at)) {
    if (await lstat(path.join(at, ".git")).catch(() => null) !== null) return at;
    if (at === path.dirname(at)) return null;
  }
}

/** Where `cwd` is: its worktree, its repository and its branch. Null outside Git or before a first commit. */
export async function readWorktree(cwd, deadlineAt) {
  const top = line(await (await gitIn(cwd, deadlineAt)).attempt("rev-parse", "--show-toplevel"));
  if (!top) return null;
  // At the top, a file name from Git means that file, whatever directory the hook ran in.
  const worktree = await realpath(top), git = await gitIn(worktree, deadlineAt);
  const head = line(await git.ask("rev-parse", "--verify", "--quiet", "HEAD"));
  if (!head) return null;
  const common = line(await git("rev-parse", "--path-format=absolute", "--git-common-dir"));
  return { git, deadlineAt, head, worktree, commonDir: await realpath(common),
    branch: line(await git.ask("symbolic-ref", "--quiet", "HEAD")) || null };
}

/**
 * The branches everybody shares: the remote's default one, with its ref, or, where
 * this clone names none, the usual names that exist here. Null when that is unknown.
 */
export async function readShared({ git }) {
  let ref;
  try { ref = line(await git.ask("symbolic-ref", "--quiet", "refs/remotes/origin/HEAD")); }
  catch (error) {
    // Git cannot read it: the default branch can be any, also one with another name than below.
    if (Number.isInteger(error.code)) return null;
    throw error;
  }
  if (ref) {
    // It can name a branch that is gone. What replaced it is not known here.
    return await git.ask("rev-parse", "--verify", "--quiet", ref) === null ? null
      : { ref, names: [ref.replace(/^refs\/remotes\/origin\//, "")] };
  }
  const usual = ["main", "master", "trunk"];
  const refs = (await git("for-each-ref", "--format=%(refname)",
    ...usual.flatMap(name => [`refs/heads/${name}`, `refs/remotes/origin/${name}`]))).split("\n");
  // A pattern also matches what is below it, such as `main/topic`.
  const names = usual.filter(name => refs.includes(`refs/heads/${name}`) || refs.includes(`refs/remotes/origin/${name}`));
  return names.length === 0 ? null : { ref: null, names };
}

/** Nobody is asked to commit or merge on a shared branch, or where none is known. */
export const isSharedBranch = (branch, shared) => shared === null
  || shared.names.includes(branch.replace(/^refs\/heads\//, ""));

/**
 * Whether Git shows here what was pushed: a remote whose branches it all keeps as remote-tracking ones,
 * which a push updates. A clone of a single branch keeps only that one, so a push of another is not seen.
 */
export async function seesPushes({ git }) {
  const found = await git.ask("config", "--null", "--get-regexp", "^remote\\..*\\.fetch$") ?? "";
  return found.split("\0").some(entry => /\n\+?refs\/heads\/\*:refs\/remotes\//.test(entry));
}

// What `*` stands for in the refspec side `pattern` where it matches `ref`: "" without one, null where it does not match.
function starIn(pattern, ref) {
  const [before, after] = pattern.split("*");
  if (after === undefined) return pattern === ref ? "" : null;
  return ref.length >= before.length + after.length && ref.startsWith(before) && ref.endsWith(after)
    ? ref.slice(before.length, ref.length - after.length) : null;
}

// The ref that the fetch settings `specs` of a remote give its branch `ref`: undefined where they leave it out.
function trackedAs(specs, ref) {
  let tracked;
  for (const spec of specs) {
    if (spec.startsWith("^")) {
      if (starIn(spec.slice(1), ref) !== null) return undefined;
      continue;
    }
    const [from, to] = spec.replace(/^\+/, "").split(":");
    // One without a destination only fetches.
    const star = tracked === undefined && to ? starIn(from, ref) : null;
    if (star !== null) tracked = to.replace("*", () => star);
  }
  return tracked;
}

// Where a push of `branch` shows when Git can tell no destination: as the branch of the same name on the remote it
// pushes to. A remote with push settings of its own sends it elsewhere, which this clone does not see.
async function sameNameRef({ git }, branch, named) {
  const remotes = named ? [named] : (await git.attempt("remote") ?? "").split("\n").filter(Boolean);
  const remote = remotes.length === 1 ? remotes[0] : "origin";
  const all = async key => (await git.ask("config", "--null", "--get-all", `remote.${remote}.${key}`) ?? "").split("\0").filter(Boolean);
  return (await all("push")).length > 0 ? undefined : trackedAs(await all("fetch"), branch);
}

// The remote-tracking refs a push of `branch` moves, those there are: its push destination and its upstream. A commit
// that someone pushed as another branch or to another remote is not this one's push. `which` can ask for those at
// one commit.
async function pushRefs(here, branch, ...which) {
  if (!branch?.startsWith("refs/heads/")) return [];
  // A pattern also matches what is below it, such as `topic/review`.
  const rows = async (...args) => (await here.git.attempt("for-each-ref", ...args) ?? "").split("\n");
  const own = (await rows("--format=%(refname)%1f%(push)%1f%(upstream)%1f%(push:remotename)", branch))
    .find(row => row.startsWith(`${branch}\x1f`));
  if (own === undefined) return [];
  const [, to, upstream, remote] = own.split("\x1f");
  const wanted = [to || await sameNameRef(here, branch, remote), upstream].filter(ref => ref?.startsWith("refs/remotes/"));
  return wanted.length === 0 ? [] : (await rows(...which, "--format=%(refname)", ...wanted)).filter(ref => wanted.includes(ref));
}
/** Whether the branch here is pushed as it is, as far as this clone knows. */
export const isPushedHead = async here => (await pushRefs(here, here.branch, `--points-at=${here.head}`)).length > 0;

/** What a push of a peer's branch brought to a remote of its `commit` and its older `commits`: the newest, or null. */
export async function pushedPart({ git }, { branch, commit, commits }) {
  const refs = await pushRefs({ git }, branch);
  const known = [commit, ...commits].filter(id => COMMIT_ID.test(id));
  if (refs.length === 0 || known.length === 0) return null;
  const list = async (...args) => new Set((await git("rev-list", "--ignore-missing", ...args)).split("\n"));
  // Git can have removed a commit that no branch holds any more.
  const [there, lacking] = await Promise.all([list("--no-walk", ...known), list(...known, "--not", ...refs)]);
  return known.find(id => there.has(id) && !lacking.has(id)) ?? null;
}

/** Settings that stop `git status` from running a filter this repository itself configured. */
async function withoutOwnFilters(git) {
  const found = (await git.ask("config", "--null", "--show-scope", "--get-regexp",
    "^filter\\..*\\.(clean|process)$") ?? "").split("\0");
  const own = found.filter((_, index) => ["local", "worktree"].includes(found[index - 1]))
    .map(entry => entry.split("\n")[0].replace(/\.[^.]*$/, ""));
  return [...NO_PROGRAMS, ...[...new Set(own)].flatMap(filter =>
    [[`${filter}.clean`, ""], [`${filter}.process`, ""], [`${filter}.required`, "false"]])];
}

/**
 * Uncommitted files: `marks` gives each a mark that changes when the file does (what was already
 * there when a turn began is not that turn's work), and `staged` names those whose change is in
 * the index, which no mark shows. Null when there are too many to compare.
 */
export async function readUncommitted({ git, worktree, deadlineAt }) {
  const status = await gitIn(worktree, deadlineAt, await withoutOwnFilters(git));
  const files = names(await status("status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all",
    "--ignore-submodules=dirty"));
  if (files.length > FILES_COMPARED) return null;
  const marks = Object.fromEntries(await Promise.all(files.map(async entry => {
    const info = await lstat(path.join(worktree, entry.slice(3))).catch(() => null);
    return [entry.slice(3), info === null ? "gone" : `${info.mtimeMs}:${info.size}`];
  })));
  return { marks, staged: files.filter(entry => !" ?!".includes(entry[0])).map(entry => entry.slice(3)) };
}

/** Files uncommitted now that were not in the same state before. */
export const changedSince = (before, now) => now === null ? []
  : Object.keys(now).filter(file => before[file] !== now[file]);

// HEAD's whole log in this worktree, newest first.
const LOG = ["log", "-g", "--encoding=UTF-8", "--date=raw", "--format=%H%x1f%gd%x1f%gs", "HEAD"];
const entriesOf = text => text.split("\n").filter(entry => entry !== "");
// Stands for an entry's commit, second and action; what the action says is not kept. Two
// entries can have all three the same, so a position also tells how many do.
const keyOf = entry => createHash("sha256").update(entry).digest("hex");
const positionOf = entries => ({ last: entries.length === 0 ? null : keyOf(entries[0]),
  alike: entries.filter(entry => entry === entries[0]).length });

/** The present end of HEAD's log in this worktree: what comes later is after it. */
export const readLogEnd = async ({ git }) => positionOf(entriesOf(await git(...LOG)));

/**
 * The commits written in a worktree after HEAD's log ended at `log`, oldest first, on
 * whatever branch. None where the log cannot be read, as on a branch without commits.
 */
export async function readWritten({ git }, log) {
  const text = await git.attempt(...LOG);
  if (text === null) return [];
  const entries = entriesOf(text);
  // Git can drop any entry, so the one that was last is found by counting those like it from
  // the oldest: a dropped one moves the place on, never back to what was there before. With
  // too few of them left, nothing tells what came after it.
  let left = log.alike;
  const added = log.last === null ? entries.length
    : Math.max(0, entries.findLastIndex(entry => keyOf(entry) === log.last && --left === 0));
  return entries.slice(0, added).map(entry => entry.split("\x1f"))
    .filter(([commit, , what]) => COMMIT_ID.test(commit) && WROTE.test(what ?? "")).map(([commit]) => commit).reverse();
}

/**
 * What this branch offers of the session's commits `wrote`, newest first, and the files
 * they changed. No date is asked: a rebase can keep an old one. A merge counts with the
 * files it resolved, never with everything it brought in.
 */
export async function readOwnCommits({ git, head }, { wrote: noted, shared }) {
  const wrote = noted.filter(commit => COMMIT_ID.test(commit));
  if (wrote.length === 0) return { commits: [], files: [] };
  const list = async (...args) => new Set((await git("rev-list", "--ignore-missing", ...args, ...wrote)).split("\n"));
  // Git can have removed a commit that no branch holds any more.
  const offered = await (shared?.ref ? list(`^${shared.ref}`) : list("--no-walk"));
  const lacking = await list(`^${head}`);
  const commits = wrote.filter(commit => offered.has(commit) && !lacking.has(commit)).reverse();
  return { commits, files: await filesOf(git, commits) };
}

// How a branch's log tells that a rebase put the branch's own commits on another one.
const REBASED = /^(?:rebase|pull)\b.*\bfinish(?:ed)?\)?: refs\/heads\/[^ ]+ onto ([0-9a-f]{40,64})$/;

/**
 * Those of `commits` that were made on this branch, by whomever, as its own log tells: it stays with the branch when
 * that is renamed, and tells a commit from a move to one that was made elsewhere.
 */
export async function madeOnBranch({ git, branch }, commits) {
  const log = entriesOf(await git.attempt("log", "-g", "--encoding=UTF-8", "--format=%H%x1f%gs", branch, "--") ?? "")
    .map(entry => entry.split("\x1f"));
  // What is older in a copy's log is the log of the branch it was copied from.
  const copied = log.findIndex(([, what]) => what.startsWith("Branch: copied "));
  const own = copied === -1 ? log : log.slice(0, copied), made = new Set();
  const left = new Set(commits);
  const take = commit => { if (left.delete(commit)) made.add(commit); };
  for (const [commit, what] of own) if (WROTE.test(what)) take(commit);
  for (const [index, [commit, what]] of own.entries()) {
    const onto = REBASED.exec(what)?.[1], before = own[index + 1]?.[0];
    if (left.size === 0) break;
    // A rebase leaves a commit as it is where it can: what the branch had before was not made by it, nor what a
    // merge in it brought in. Git can have dropped the older entries: then the rebase tells the most there is.
    if (onto === undefined) continue;
    entriesOf(await git.attempt("rev-list", "--ignore-missing", "--first-parent", commit, `^${onto}`,
      ...before === undefined ? [] : [`^${before}`]) ?? "").forEach(take);
  }
  return made;
}

/** The files `commits` changed; a merge counts with the files it resolved. */
export async function filesOf(git, commits) {
  if (commits.length === 0) return [];
  return [...new Set(names(await git("show", "--format=", "--name-only", "-z", "--no-renames",
    "--no-ext-diff", "--cc", ...commits)))];
}

/** Whether `commit` and HEAD have a common ancestor, without which Git merges nothing. */
export const hasBase = async ({ git, head }, commit) => line(await git.attempt("merge-base", head, commit)) !== null;

/**
 * The commits of this branch that the shared one and `except` lack, newest first. Null where the shared branch is
 * not known: then nothing tells where this branch begins.
 */
export async function readBranchCommits({ git, branch }, { shared, except }) {
  if (shared === null) return null;
  const bases = shared.ref ? [shared.ref] : shared.names.flatMap(name => [`refs/heads/${name}`, `refs/remotes/origin/${name}`]);
  const text = await git.attempt("rev-list", "--ignore-missing", `--max-count=${COMMITS_KEPT}`,
    "HEAD", ...bases.filter(ref => ref !== branch).map(ref => `^${ref}`), ...except ? [`^${except}`] : []);
  return (text ?? "").split("\n").filter(commit => COMMIT_ID.test(commit));
}

/** The files changed by those of `commits` that `tip` has and `other` lacks. */
export async function filesMissingFrom({ git }, commits, tip, other) {
  const lacking = new Set((await git("rev-list", tip, "--not", other)).split("\n"));
  return filesOf(git, commits.filter(commit => lacking.has(commit)));
}

/** Whether `tip` has the commit `wanted`. */
export const contains = async ({ git }, wanted, tip) => await git.attempt("merge-base", "--is-ancestor", wanted, tip) !== null;

/** Whether the branch a commit landed on still has it, and this one does not. */
export async function offersWork(here, { commit, branch }) {
  // A branch rebased, reset or deleted since no longer offers this commit.
  return !await contains(here, commit, here.head) && await contains(here, commit, branch);
}

// One text per changed file, without the line numbers and object ids that differ
// when the same change is made on another base. A binary file keeps its ids.
const changes = patch => patch.split(/^(?=diff --git )/m).filter(text => text.startsWith("diff --git "))
  .map(text => text.includes("\n@@ ") ? text.split("\n").filter(row => !/^(?:index |@@ )/.test(row)).join("\n").trimEnd()
    : text.trimEnd());

/**
 * How many of `files` a landed commit changed in a way the default branch did not
 * take, as far as this branch holds it. A squash brings the same change under another
 * commit, and then the branch it came from is over, while it is still the last change the
 * default branch made to that file: a revert or a later change can take it back. Anything
 * else still has to merge: a cherry-pick leaves the peer's branch open, and the two can
 * still conflict.
 */
export async function countMissing({ git, head }, commit, files, shared) {
  if (!shared?.ref || files.length === 0 || files.length > FILES_LOOKED_UP) return files.length;
  const fork = line(await git.ask("merge-base", commit, head));
  const base = line(await git.ask("merge-base", shared.ref, head));
  if (!fork || !base) return files.length;
  const patch = ["-p", "--full-index", "--no-renames", "--no-color", "--no-ext-diff", "--no-textconv",
    "--submodule=short"];
  const theirs = changes(await git("diff", ...patch, fork, commit, "--", ...files));
  // Newest first: the first change named for a file is the one that holds.
  const last = new Map();
  for (const change of changes(await git("log", "--format=", "--no-merges", ...patch, `${fork}..${base}`, "--", ...files))) {
    const file = change.split("\n", 1)[0];
    if (!last.has(file)) last.set(file, change);
  }
  return theirs.filter(change => last.get(change.split("\n", 1)[0]) !== change).length;
}

/** The files that differ between two commits, as one side's own changes since a check: null when Git cannot say. */
export async function changedBetween({ git }, from, to) {
  if (!COMMIT_ID.test(from) || !COMMIT_ID.test(to)) return null;
  const text = await git.attempt("diff", "--name-only", "-z", "--no-renames", "--no-ext-diff", "--no-textconv",
    from, to);
  return text === null ? null : names(text);
}
