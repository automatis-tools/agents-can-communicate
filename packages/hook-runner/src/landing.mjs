import { readFile } from "node:fs/promises";
import path from "node:path";

import { landingDir, writeLandingFile } from "@agents-can-communicate/cli/hook-support";
import { withWriterMutex } from "@agents-can-communicate/storage-filesystem";

import { changedSince, countMissing, filesMissingFrom, isSharedBranch, nearestCheckout, offersWork, readOwnCommits, readShared,
  readUncommitted, readWorktree } from "./landing-git.mjs";

// Landing: whoever finishes second merges what the first one finished
// (docs/design/2026-12-16-landing.md). ACC only reads Git here; the agent makes
// every commit and merge. An error ends the turn, as everywhere in this package.
// The runner calls in here only where a person turned landing on.

// One request may be repeated once, and all requests of one turn together end here.
const SAME_REQUEST = 2;
const REQUESTS_PER_TURN = 4;
const BRANCHES_KEPT = 8;
const KEEP_MS = 30 * 24 * 3_600_000;
const TRIES = 5;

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
 * Publish one session's entry, made by `change` from the current one. `decidedAt` is
 * the number of landings it was decided on: if a peer landed since, nothing is written.
 */
async function publish({ root, clock, deadlineAt, sessionId, change, landing = false, decidedAt }) {
  return withWriterMutex({ locks: path.join(landingDir(root), "locks") },
    { root, clock, deadlineAt }, async () => {
      const state = await readState(root);
      if (decidedAt !== undefined && state.landings !== decidedAt) return false;
      const oldest = Date.parse(clock.now()) - KEEP_MS;
      const kept = Object.entries(state.sessions).filter(([, item]) => Date.parse(item?.at) >= oldest);
      await writeLandingFile(stateFile(root), { landings: state.landings + (landing ? 1 : 0),
        sessions: { ...Object.fromEntries(kept), [sessionId]: change(state.sessions[sessionId]) } });
      return true;
    });
}

// A worktree as this turn first saw it: what is uncommitted there was left by somebody
// else, and the session's commits begin at `start`.
const seen = async (here, at, unended) => ({ commonDir: here.commonDir, head: here.head,
  start: unended[here.worktree] ?? { at, head: here.head }, uncommitted: await readUncommitted(here) });

// Where the commits of turns that never ended begin, by worktree. A client that the
// user interrupts runs no Stop hook, and what that turn committed is still its work.
const unendedOf = entry => !entry?.turn ? entry?.unended ?? {} : entry.turn.ended ? {}
  : { ...Object.fromEntries(Object.entries(entry.turn.worktrees).map(([place, item]) => [place, item.start])), ...entry.unended };

/**
 * Note where a turn starts, so its end can tell this session's work from what
 * the user, a peer or an earlier turn had left in the worktree.
 */
export async function noteTurnStart({ root, clock, deadlineAt, sessionId, cwd }) {
  const note = { root, clock, sessionId, deadlineAt };
  const at = clock.now();
  let unended;
  // The last turn's note goes first: should Git not answer, this turn has none.
  await publish({ ...note, change: known => ({ at, since: known?.since ?? at, landed: known?.landed ?? [],
    wrote: known?.wrote ?? [], unended: unended = unendedOf(known), turn: null }) });
  const here = await readWorktree(cwd, deadlineAt);
  const place = here?.worktree ?? null;
  const worktrees = here === null ? {} : { [place]: await seen(here, at, unended) };
  await publish({ ...note, change: known => ({ ...known, turn: { at, place, worktrees, requests: {} } }) });
}

/**
 * Note a worktree a turn moved to, before the session's first tool call there: its
 * commits and uncommitted files are somebody else's until then, also when it is new.
 */
export async function noteToolCall({ root, clock, deadlineAt, sessionId, cwd }) {
  const { turn, unended } = (await readState(root)).sessions[sessionId] ?? {};
  if (!turn) return;
  let place = await nearestCheckout(cwd), found = null;
  if (place === null || place === turn.place) return;
  if (turn.worktrees[place] === undefined) {
    const here = await readWorktree(cwd, deadlineAt);
    if (here === null || here.worktree === turn.place) return;
    place = here.worktree;
    found = turn.worktrees[place] ?? await seen(here, clock.now(), unended);
  }
  await publish({ root, clock, sessionId, deadlineAt, change: known => known?.turn?.at !== turn.at ? known
    : { ...known, turn: { ...known.turn, place,
      worktrees: { ...(found === null ? {} : { [place]: found }), ...known.turn.worktrees } } } });
}

/** The landed commit to merge first, with how many files both sides changed; null when none is due. */
async function mergeDue({ here, shared, own, uncommitted, state, sessionId, open }) {
  const changed = new Set([...own.files, ...uncommitted]);
  const landed = Object.entries(state.sessions).filter(([id]) => id !== sessionId)
    .flatMap(([id, item]) => (item.landed ?? []).map(landing => ({ id, ...landing })))
    .filter(item => item.commonDir === here.commonDir && item.worktree !== here.worktree
      && item.branch !== here.branch
      // Work that was over before this session began is ordinary Git history.
      && (open.has(item.id) || Date.parse(item.at) >= Date.parse(state.sessions[sessionId].since)))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  for (const item of landed) {
    // The recorded names answer for most landings without asking Git.
    if (!item.files.some(file => changed.has(file)) || !await offersWork(here, item)) continue;
    // What one side already merged from the other is no longer between them.
    const ours = new Set([...await filesMissingFrom(here, own.commits, here.head, item.commit), ...uncommitted]);
    const theirs = await filesMissingFrom(here, item.commits, item.commit, here.head);
    const files = await countMissing(here, item.commit, theirs.filter(file => ours.has(file)), shared);
    if (files > 0) return { commit: item.commit, files };
  }
  return null;
}

/** Where the other open sessions are: in this very worktree, or perhaps in another one of this repository. */
async function readPeers({ here, state, open, deadlineAt }) {
  // A session opened above its repository works in a place ACC has not seen yet.
  const unknown = { commonDir: here.commonDir, worktree: null };
  const places = await Promise.all([...open].map(async ([id, root]) => {
    // Where it was last seen; before its first turn, where it was opened.
    const turn = state.sessions[id]?.turn;
    if (turn) return turn.place === null ? unknown
      : { worktree: turn.place, commonDir: turn.worktrees[turn.place].commonDir };
    if (typeof root !== "string") return unknown;
    return readWorktree(root, deadlineAt).then(place => place ?? unknown, error => {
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

// No file name is repeated here: a repository chooses its own, and this text is ACC's.
function mergeText({ commit, files }, uncommitted) {
  // The whole id: a fetched tag can have a shortened one as its name.
  return `${ON}Another session finished a different task in this repository and committed it as ${commit.slice(0, 12)}. `
    + `You both changed ${files === 1 ? "one file" : `${files} files`}. Before you finish: `
    + `${uncommitted ? "commit your work on your branch. " : ""}Read that commit first: git show ${commit}. `
    + "If it does something your user would not accept, do not merge it: say so and finish. "
    + `Otherwise run: git merge ${commit}. Resolve any conflict so that both tasks fully hold: keep the behaviour, the `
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
  const open = new Map(openSessions.map(item => [item.sessionId, item.checkoutRoot]));
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    const state = await readState(root);
    const mine = state.sessions[sessionId];
    // Without a note of how this turn began, nothing here is known to be its work.
    if (!mine?.turn) return null;
    const here = await readWorktree(cwd, deadlineAt);
    const { text, change, lands } = await decide({ here, state, mine, sessionId, open, canHold, deadlineAt, at: clock.now() });
    // Git was read outside the lock. If a peer landed meanwhile, look again.
    if (await publish({ root, clock, deadlineAt, sessionId, landing: lands, decidedAt: state.landings,
      change: known => ({ ...known, ...change }) })) return text;
  }
  return null;
}

/** What the end of a turn asks for, if anything, and what to remember of it. */
async function decide({ here, state, mine, sessionId, open, canHold, deadlineAt, at }) {
  const { turn } = mine;
  const ended = { turn: { ...turn, ended: true } };
  // A detached HEAD has no branch to commit on or to offer. In a worktree ACC did
  // not see the session in, nothing tells its work from anybody else's.
  const before = turn.worktrees[here?.worktree];
  if (!before || here.branch === null) return { text: null, change: ended, lands: false };
  const isThis = item => item.branch === here.branch && item.commonDir === here.commonDir;
  const replaced = (list, item) => [...list.filter(other => !isThis(other)),
    { ...item, branch: here.branch, commonDir: here.commonDir }].slice(-BRANCHES_KEPT);
  const shared = await readShared(here);
  const own = await readOwnCommits(here, { since: mine.since, start: before.start, shared,
    known: mine.wrote.find(isThis)?.commits ?? [] });
  const wrote = replaced(mine.wrote, { commits: own.commits });

  let request = null, text = null;
  const holds = canHold && !isSharedBranch(here.branch, shared);
  const fresh = holds && before.uncommitted !== null ? changedSince(before.uncommitted, await readUncommitted(here)) : [];
  if (holds && (fresh.length > 0 || own.commits.length > 0 && here.head !== before.head)) {
    const peers = await readPeers({ here, state, open, deadlineAt });
    // Two sessions in one worktree: its uncommitted files may be the other's half-done work.
    const due = peers.inside ? null : await mergeDue({ here, shared, state, sessionId, open, own, uncommitted: fresh });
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
    if (request !== null && (turn.requests[request] ?? 0) < SAME_REQUEST && total < REQUESTS_PER_TURN) {
      return { text, lands: false, change: { wrote, turn: { ...turn, askedAt: request === "commit" ? here.head : turn.askedAt,
        requests: { ...turn.requests, [request]: (turn.requests[request] ?? 0) + 1 } } } };
    }
  }
  const lands = own.commits.length > 0 && !mine.landed.some(item => item.commit === here.head);
  return { text: null, lands, change: { wrote, ...ended,
    ...(lands ? { landed: replaced(mine.landed, { commit: here.head, at, ...own, worktree: here.worktree }) } : {}) } };
}
