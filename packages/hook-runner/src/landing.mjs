import { readFile } from "node:fs/promises";
import path from "node:path";

import { oneLine } from "@agents-can-communicate/adapter-sdk";
import { landingDir, readLandingEnabled, writeLandingFile } from "@agents-can-communicate/cli/hook-support";
import { withWriterMutex } from "@agents-can-communicate/storage-filesystem";

import { changedSince, filesMissingFrom, isNewWorktree, isSharedBranch, offersWork, readOwnCommits, readUncommitted, readUpstream, readWorktree }
  from "./landing-git.mjs";

// Landing: whoever finishes second merges what the first one finished
// (docs/design/2026-12-16-landing.md). ACC only reads Git here; the agent makes
// every commit and merge. An error ends the turn, as everywhere in this package.

// One request may be repeated once, and all requests of one turn together end here.
const SAME_REQUEST = 2;
const REQUESTS_PER_TURN = 4;
const BRANCHES_KEPT = 8;
const FILES_NAMED = 8;
const NAME_LENGTH = 120;
const KEEP_MS = 30 * 24 * 3_600_000;
const TRIES = 5;
// A prompt waits for the note at most this long, and the note leaves the rest
// of the hook's budget to what the prompt came for.
const NOTE_MS = 1_500;
const NOTE_RESERVE_MS = 1_500;

const stateFile = root => path.join(landingDir(root), "state.json");

async function readState(root) {
  let value;
  try { value = JSON.parse(await readFile(stateFile(root), "utf8")); }
  catch (error) { if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error; }
  const sessions = value?.sessions;
  return { landings: Number.isSafeInteger(value?.landings) ? value.landings : 0,
    sessions: sessions !== null && typeof sessions === "object" ? sessions : {} };
}

/**
 * Publish one session's entry. `decidedAt` is the number of landings the entry
 * was decided on: if a peer landed since, nothing is written.
 */
async function publish({ root, clock, deadlineAt, sessionId, entry, landing = false, decidedAt }) {
  return withWriterMutex({ locks: path.join(landingDir(root), "locks") },
    { root, clock, deadlineAt }, async () => {
      const state = await readState(root);
      if (decidedAt !== undefined && state.landings !== decidedAt) return false;
      const oldest = Date.parse(clock.now()) - KEEP_MS;
      const kept = Object.entries(state.sessions).filter(([, item]) => Date.parse(item?.turn?.at) >= oldest);
      await writeLandingFile(stateFile(root), { landings: state.landings + (landing ? 1 : 0),
        sessions: { ...Object.fromEntries(kept), [sessionId]: entry } });
      return true;
    });
}

/**
 * Note where a turn starts, so its end can tell this session's work from what
 * the user, a peer or an earlier turn had left in the worktree.
 */
export async function noteTurnStart({ root, clock, deadlineAt, sessionId, cwd }) {
  if (!await readLandingEnabled(root)) return;
  const until = Math.min(Date.now() + NOTE_MS, deadlineAt - NOTE_RESERVE_MS);
  const here = await readWorktree(cwd, until);
  // A session can be opened above its repository and go there during the turn.
  const known = (await readState(root)).sessions[sessionId];
  const turn = { at: clock.now(), head: here?.head ?? null,
    uncommitted: here === null ? null : await readUncommitted(here),
    worktree: here?.worktree ?? null, commonDir: here?.commonDir ?? null, requests: {} };
  const start = here !== null && known?.start?.worktree === here.worktree ? known.start
    : { at: turn.at, head: turn.head, uncommitted: turn.uncommitted, worktree: turn.worktree };
  await publish({ root, clock, deadlineAt: until, sessionId, entry: { landed: known?.landed ?? [], start, turn } });
}

/** The landed commit to merge first, with the files both sides changed; null when none is due. */
async function mergeDue({ here, upstream, own, uncommitted, state, sessionId, start, open }) {
  const overlap = (theirs, ours) => theirs.filter(file => ours.includes(file)).sort();
  const landed = Object.entries(state.sessions).filter(([id]) => id !== sessionId)
    .flatMap(([id, item]) => (item.landed ?? []).map(landing => ({ id, ...landing })))
    .filter(item => item.commonDir === here.commonDir && item.worktree !== here.worktree
      && item.branch !== here.branch
      // Work that was over before this session began is ordinary Git history.
      && (open.has(item.id) || Date.parse(item.at) >= Date.parse(start.at)))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  for (const item of landed) {
    // The recorded names answer for most landings without asking Git.
    if (overlap(item.files, [...own.files, ...uncommitted]).length === 0) continue;
    if (!await offersWork(here, item, upstream)) continue;
    // What one side already merged from the other is no longer between them.
    const both = overlap(await filesMissingFrom(here, item.commits, item.commit, here.head),
      [...await filesMissingFrom(here, own.commits, here.head, item.commit), ...uncommitted]);
    if (both.length > 0) return { commit: item.commit, files: both };
  }
  return null;
}

/** Where the other open sessions are: in this very worktree, or in another one of this repository. */
async function readPeers({ here, state, open, deadlineAt }) {
  const places = await Promise.all([...open].map(async ([id, root]) => {
    // Where its last turn began; before its first one, where it was opened.
    const turn = state.sessions[id]?.turn;
    if (turn?.worktree) return turn;
    if (typeof root !== "string") return null;
    return readWorktree(root, deadlineAt).catch(error => {
      // A peer's directory can be gone; that says nothing about this one.
      if (Date.now() >= deadlineAt) throw error;
      return null;
    });
  }));
  const sameRepository = places.filter(place => place?.commonDir === here.commonDir);
  return { inside: sameRepository.some(place => place.worktree === here.worktree),
    elsewhere: sameRepository.some(place => place.worktree !== here.worktree) };
}

const ON = "ACC landing is on for this repository: sessions that work on it at the same time finish "
  + "with branches that merge. ";

const named = file => JSON.stringify(oneLine(file.length > NAME_LENGTH ? `${file.slice(0, NAME_LENGTH)}...` : file));

function mergeText({ commit, files }, uncommitted) {
  const id = commit.slice(0, 12);
  const more = files.length > FILES_NAMED ? ` and ${files.length - FILES_NAMED} more` : "";
  return `${ON}Another session finished a different task in this repository and committed it as ${id}. `
    + `You both changed ${files.slice(0, FILES_NAMED).map(named).join(", ")}${more}. Before you finish: `
    + `${uncommitted ? "commit your work on your branch. " : ""}Read that commit first: git show ${id}. `
    + `Then run: git merge ${id}. Resolve any conflict so that both tasks fully hold: keep the behaviour, the `
    + "names and the signatures each task asked for. Run the relevant tests, commit, and finish. Do not push or "
    + "change another branch for this.";
}

const COMMIT_TEXT = `${ON}Before you finish: other sessions work in this repository on their own tasks and will `
  + "build on your result. Commit your work on your current branch, without files that do not belong to it. In the "
  + "commit message say what your task required, including names and signatures others must keep. Then finish.";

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
    const mine = state.sessions[sessionId];
    const here = await readWorktree(cwd, deadlineAt);
    // Without a note of how this turn began, nothing here is known to be its work.
    // A detached HEAD has no branch to commit on or to offer.
    if (mine === undefined || here === null || here.branch === null) return null;
    let { start, turn } = mine;
    if (turn.worktree !== here.worktree) {
      // The session moved here during the turn. In a worktree it added itself
      // everything is its work; in an older one only the commits it wrote are.
      const uncommitted = await isNewWorktree(here, turn.at) ? {} : null;
      start = { at: turn.at, head: null, uncommitted };
      turn = { ...turn, head: null, uncommitted };
    }
    const upstream = await readUpstream(here);
    const now = await readUncommitted(here);
    const own = await readOwnCommits(here, { since: start.at, from: start.head, upstream });
    const fresh = changedSince(turn.uncommitted, now);
    const worked = fresh.length > 0 || own.commits.length > 0 && here.head !== turn.head;

    let request = null, text = null;
    if (canHold && worked && !isSharedBranch(here.branch, upstream)) {
      const peers = await readPeers({ here, state, open, deadlineAt });
      // Two sessions in one worktree: its uncommitted files may be the other's half-done work.
      const due = peers.inside ? null : await mergeDue({ here, upstream, state, sessionId, start, open,
        own, uncommitted: changedSince(start.uncommitted, now) });
      // What is still uncommitted after a commit ACC asked for was left out on purpose.
      const asked = turn.askedAt !== undefined && turn.askedAt !== here.head;
      if (due !== null) {
        request = `merge ${due.commit}`;
        text = mergeText(due, fresh.length > 0);
      } else if (fresh.length > 0 && !asked && peers.elsewhere && !peers.inside) {
        request = "commit";
        text = COMMIT_TEXT;
      }
      const total = Object.values(turn.requests).reduce((sum, count) => sum + count, 0);
      if (request !== null && ((turn.requests[request] ?? 0) >= SAME_REQUEST || total >= REQUESTS_PER_TURN)) {
        request = null;
      }
    }

    let entry;
    if (request !== null) {
      entry = { ...mine, turn: { ...mine.turn, askedAt: request === "commit" ? here.head : turn.askedAt,
        requests: { ...turn.requests, [request]: (turn.requests[request] ?? 0) + 1 } } };
    } else if (own.commits.length > 0 && !mine.landed.some(item => item.commit === here.head)) {
      entry = { ...mine, landed: [...mine.landed.filter(item => item.branch !== here.branch),
        { commit: here.head, branch: here.branch, at: clock.now(), ...own,
          worktree: here.worktree, commonDir: here.commonDir }].slice(-BRANCHES_KEPT) };
    } else return null;
    // Git was read outside the lock. If a peer landed meanwhile, look again.
    if (await publish({ root, clock, deadlineAt, sessionId, entry, landing: request === null,
      decidedAt: state.landings })) return request === null ? null : text;
  }
  return null;
}
