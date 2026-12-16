import { readFile } from "node:fs/promises";
import path from "node:path";

import { oneLine, runExecutable } from "@agents-can-communicate/adapter-sdk";
import { hermeticEnv, installedGit, landingDir, readLandingEnabled, writeLandingFile }
  from "@agents-can-communicate/cli/hook-support";
import { withWriterMutex } from "@agents-can-communicate/storage-filesystem";

// Landing: whoever finishes second merges what the first one finished
// (docs/design/2026-12-16-landing.md). ACC only reads Git here; the agent makes
// every commit and merge. An error ends the turn, as everywhere in this package.

const ASKS = 2;
const FILES_NAMED = 8;
const KEEP_MS = 30 * 24 * 3_600_000;
const TRIES = 3;

const stateFile = root => path.join(landingDir(root), "state.json");

async function readState(root) {
  let value;
  try { value = JSON.parse(await readFile(stateFile(root), "utf8")); }
  catch (error) { if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error; }
  const sessions = value?.sessions;
  return { revision: Number.isSafeInteger(value?.revision) ? value.revision : 0,
    sessions: sessions !== null && typeof sessions === "object" ? sessions : {} };
}

/** Publish one session's entry, unless another session changed the state since it was read. */
async function publish({ root, clock, deadlineAt, sessionId, entry, revision }) {
  return withWriterMutex({ locks: path.join(landingDir(root), "locks") },
    { root, clock, deadlineAt }, async () => {
      const state = await readState(root);
      if (revision !== undefined && state.revision !== revision) return false;
      const oldest = Date.parse(clock.now()) - KEEP_MS;
      const kept = Object.entries(state.sessions)
        .filter(([, item]) => Date.parse(item?.landedAt ?? item?.startedAt) >= oldest);
      await writeLandingFile(stateFile(root), { revision: state.revision + 1,
        sessions: { ...Object.fromEntries(kept), [sessionId]: entry } });
      return true;
    });
}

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
const names = value => (value ?? "").split("\0").filter(name => name !== "");

async function readWorktree(cwd, deadlineAt) {
  const git = await gitIn(cwd, deadlineAt);
  const top = line(await git("rev-parse", "--show-toplevel"));
  const head = line(await git("rev-parse", "--verify", "--quiet", "HEAD"));
  if (!top || !head) return null;
  return { git, head, worktree: path.resolve(top),
    commonDir: path.resolve(cwd, line(await git("rev-parse", "--path-format=absolute", "--git-common-dir"))),
    branch: line(await git("symbolic-ref", "--quiet", "HEAD")) };
}

async function readChanges(git) {
  const tracked = [], untracked = [];
  for (const entry of names(await git("status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"))) {
    (entry.startsWith("??") ? untracked : tracked).push(entry.slice(3));
  }
  return { tracked, untracked };
}

const contains = async (git, commit, tip) => await git("merge-base", "--is-ancestor", commit, tip) !== null;

/** The landed commit to merge first, with the files both sides changed; null when none is due. */
async function mergeDue({ here, changes, state, sessionId, mine, open }) {
  const landed = Object.entries(state.sessions)
    .filter(([id, item]) => id !== sessionId && typeof item?.landed === "string"
      && item.commonDir === here.commonDir && item.worktree !== here.worktree
      // Work that was over before this session began is ordinary Git history.
      && (open.has(id) || Date.parse(item.landedAt) >= Date.parse(mine.startedAt)))
    .sort(([, a], [, b]) => Date.parse(a.landedAt) - Date.parse(b.landedAt));
  for (const [, item] of landed) {
    if (await contains(here.git, item.landed, here.head)) continue;
    // A branch rebased, reset or deleted since no longer offers this commit.
    if (item.branch !== null && !await contains(here.git, item.landed, item.branch)) continue;
    const base = line(await here.git("merge-base", here.head, item.landed));
    if (!base) continue;
    const diff = (...range) => here.git("diff", "--name-only", "-z", "--no-renames", "--no-ext-diff", ...range, "--");
    const theirs = new Set(names(await diff(base, item.landed)));
    const ours = new Set([...names(await diff(base)), ...changes.untracked]);
    const both = [...theirs].filter(file => ours.has(file)).sort();
    if (both.length > 0) return { commit: item.landed, files: both };
  }
  return null;
}

/** Whether another open session works in a different worktree of this repository. */
async function peerElsewhere({ here, open, deadlineAt }) {
  const roots = new Set([...open.values()].filter(root => typeof root === "string"
    && path.resolve(root) !== here.worktree));
  for (const root of roots) {
    const there = await readWorktree(root, deadlineAt).catch(error => {
      // A peer's directory can be gone; that says nothing about this one.
      if (Date.now() >= deadlineAt) throw error;
      return null;
    });
    if (there !== null && there.commonDir === here.commonDir && there.worktree !== here.worktree) return true;
  }
  return false;
}

/** Whether the session itself made a commit, as opposed to pulling the default branch. */
async function madeCommits(here, mine) {
  const upstream = line(await here.git("rev-parse", "--verify", "--quiet", "refs/remotes/origin/HEAD"));
  const count = line(await here.git("rev-list", "--count", here.head, "--not", mine.start,
    ...(upstream ? [upstream] : [])));
  return count !== null && count !== "0";
}

const ON = "ACC landing is on for this repository: sessions that work on it at the same time finish "
  + "with branches that merge. ";

function mergeText({ commit, files }, dirty) {
  const id = commit.slice(0, 12);
  const shown = files.slice(0, FILES_NAMED).map(file => JSON.stringify(oneLine(file))).join(", ");
  const more = files.length > FILES_NAMED ? ` and ${files.length - FILES_NAMED} more` : "";
  return `${ON}Another session finished a different task in this repository and committed it as ${id}. `
    + `You both changed ${shown}${more}. Before you finish: ${dirty ? "commit your work on your branch. " : ""}`
    + `Read that commit first: git show ${id}. Then run: git merge ${id}. Resolve any conflict so that both `
    + "tasks fully hold: keep the behaviour, the names and the signatures each task asked for. Run the relevant "
    + "tests, commit, and finish. Do not push or change another branch for this.";
}

const COMMIT_TEXT = `${ON}Before you finish: other sessions work in this repository on their own tasks and will `
  + "build on your result. Commit your work on your current branch, without files that do not belong to it. In the "
  + "commit message say what your task required, including names and signatures others must keep. Then finish.";

/** Remember where a session started, so its own commits can be told from older ones. */
export async function noteLandingStart({ root, clock, deadlineAt, sessionId, cwd }) {
  if (!await readLandingEnabled(root)) return;
  if ((await readState(root)).sessions[sessionId] !== undefined) return;
  const here = await readWorktree(cwd, deadlineAt);
  if (here === null) return;
  await publish({ root, clock, deadlineAt, sessionId,
    entry: { start: here.head, startedAt: clock.now(), asked: {} } });
}

/**
 * Decide the end of a turn: the text that holds it open, or null when it may end.
 *
 * `openSessions` are the other sessions still present, by id, with the directory
 * each one was opened in. `canHold` is false for a client that cannot continue a
 * turn; its commits still land.
 */
export async function landTurn({ root, clock, deadlineAt, sessionId, cwd, openSessions, canHold }) {
  if (!await readLandingEnabled(root)) return null;
  const open = new Map(openSessions.map(item => [item.sessionId, item.checkoutRoot]));
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    const state = await readState(root);
    const here = await readWorktree(cwd, deadlineAt);
    if (here === null) return null;
    const mine = state.sessions[sessionId]
      ?? { start: here.head, startedAt: clock.now(), asked: {} };
    const changes = await readChanges(here.git);
    const asked = mine.asked ?? {};
    const dirty = changes.tracked.length > 0 || changes.untracked.length > 0;
    const hold = key => ({ ...mine, asked: { ...asked, [key]: (asked[key] ?? 0) + 1 }, askedAt: here.head });
    const may = key => canHold && (asked[key] ?? 0) < ASKS;

    let entry, text = null;
    const due = canHold ? await mergeDue({ here, changes, state, sessionId, mine, open }) : null;
    // Files left untracked after a commit ACC asked for were left out on purpose.
    const uncommitted = changes.tracked.length > 0
      || changes.untracked.length > 0 && (mine.askedAt === undefined || mine.askedAt === here.head);
    if (due !== null && may(`merge ${due.commit}`)) {
      entry = hold(`merge ${due.commit}`);
      text = mergeText(due, dirty);
    } else if (uncommitted && may(`commit ${here.head}`) && await peerElsewhere({ here, open, deadlineAt })) {
      entry = hold(`commit ${here.head}`);
      text = COMMIT_TEXT;
    } else if (here.head !== mine.landed && await madeCommits(here, mine)) {
      entry = { ...mine, landed: here.head, landedAt: clock.now(), branch: here.branch,
        worktree: here.worktree, commonDir: here.commonDir };
    } else return null;
    // Git was read outside the lock. If a peer landed meanwhile, look again.
    if (await publish({ root, clock, deadlineAt, sessionId, entry, revision: state.revision })) return text;
  }
  return null;
}
