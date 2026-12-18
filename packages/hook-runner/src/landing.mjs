import { readFile, realpath } from "node:fs/promises";
import path from "node:path";

import { landingDir, writeLandingFile } from "@agents-can-communicate/cli/hook-support";
import { withWriterMutex } from "@agents-can-communicate/storage-filesystem";

import { changedSince, countMissing, filesMissingFrom, isSharedBranch, nearestCheckout, offersWork, readLogEnd,
  readOwnCommits, readShared, readUncommitted, readWorktree, readWritten, showsWithoutFetching } from "./landing-git.mjs";
import { COMMIT_TEXT, mergeText } from "./landing-text.mjs";

// Landing: whoever finishes second merges what the first one finished (docs/design/2026-12-16-landing.md).
// ACC only reads Git here; the agent makes every commit and merge. An error ends the turn, as everywhere
// in this package. The runner calls in here only where a person turned landing on.
//
// A session's home is the checkout it worked in when ACC first noted one of its turns. Only a turn that
// stays at home is judged: one that works anywhere else asks for nothing and lands nothing, and neither
// does a turn at a home where another session was when it began, or came during it. `where` is the
// directory a session was last seen in, and a directory inside a home is at that home, whatever
// checkout Git or a `.git` there says it is in.

// One request may be repeated once, and all requests of one turn together end here.
const SAME_REQUEST = 2;
const REQUESTS_PER_TURN = 4;
const BRANCHES_KEPT = 8;
// As many as fit in one command line on Windows; a session's oldest ones leave first.
const COMMITS_KEPT = 500;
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

const visited = item => item?.turn ? { ...item, turn: { ...item.turn, visited: true } } : item;
// A name that only begins like the home's is another directory.
const within = (dir, home) => typeof dir === "string" && typeof home === "string"
  && (dir === home || dir.startsWith(home.endsWith(path.sep) ? home : home + path.sep));
const atHome = (dir, item) => within(dir, item?.home?.checkout);

/**
 * Publish one session's entry, made by `change` from the current one, and return all entries.
 * `visits` is a directory this session works in away from its home: the turn of every other
 * session at home there is visited. `decidedOn` is the state a decision was made on: if a peer
 * landed since, or this session's turn changed, nothing is written and the answer is null.
 */
async function publish({ root, clock, deadlineAt, sessionId, change, visits = null, landing = false, decidedOn }) {
  return withWriterMutex({ locks: path.join(landingDir(root), "locks") },
    { root, clock, deadlineAt }, async () => {
      const state = await readState(root);
      const turnIn = ({ sessions }) => JSON.stringify(sessions[sessionId]?.turn);
      if (decidedOn !== undefined && (state.landings !== decidedOn.landings || turnIn(state) !== turnIn(decidedOn))) return null;
      const oldest = Date.parse(clock.now()) - KEEP_MS;
      const kept = Object.entries(state.sessions).filter(([id, item]) => id !== sessionId && Date.parse(item?.at) >= oldest)
        .map(([id, item]) => [id, atHome(visits, item) ? visited(item) : item]);
      const sessions = { ...Object.fromEntries(kept), [sessionId]: change(state.sessions[sessionId]) };
      await writeLandingFile(stateFile(root), { landings: state.landings + (landing ? 1 : 0), sessions });
      return sessions;
    });
}

// A start that was noted for another turn says nothing about this one. No start is noted
// while landing is off, so one from before that is of another turn. While it is on, two ids
// can tell; a hook may come without one.
const isTurn = (turn, { period, turnId }) => Boolean(turn) && turn.period === period
  && (turnId === null || turn.id === null || turn.id === turnId);

const withWritten = (wrote, written) => written.length === 0 ? wrote
  : [...new Set([...wrote, ...written])].slice(-COMMITS_KEPT);

/**
 * Note where a turn starts, so its end can tell this session's work from what the user,
 * a peer or an earlier turn had left at home. The turn is noted before Git is read: an end
 * that comes before the note of Git is finished asks for nothing. A message that joins the
 * running turn starts none, so what this turn did before it stays the session's.
 */
async function noteTurnStart({ turnId = null, ...note }) {
  const { root, clock, deadlineAt, sessionId, cwd, period, openSessions } = note;
  const { sessions } = await readState(root);
  const mine = sessions[sessionId];
  if (turnId !== null && mine?.turn?.id === turnId && mine.turn.period === period) return noteToolCall(note);
  const dir = await realpath(cwd).catch(() => null);
  const checkout = dir === null ? null : await nearestCheckout(dir).catch(() => null);
  const home = mine?.home ?? { checkout };
  const away = !within(dir, home.checkout);
  // An open session last seen here may still run a command here.
  const open = new Set((await openSessions()).map(item => item.sessionId));
  const visited = Object.entries(sessions).some(([id, item]) => id !== sessionId && open.has(id) && within(item?.where, home.checkout));
  const at = clock.now();
  await publish({ root, clock, deadlineAt, sessionId, visits: away ? dir : null, change: known => ({
    landed: [], wrote: [], since: at, ...known, at, where: dir, home: known?.home ?? home,
    turn: { id: turnId, period, at, away, visited, requests: {} } }) });
  if (away) return;
  const here = await readWorktree(home.checkout, deadlineAt);
  // Git can pass over a directory that only looks like a checkout.
  if (here === null || here.worktree !== home.checkout) return;
  const start = { worktree: here.worktree, log: await readLogEnd(here), uncommitted: await readUncommitted(here) };
  await publish({ root, clock, deadlineAt, sessionId, change: known => known?.turn?.at !== at ? known : { ...known,
    home: { checkout: here.worktree, worktree: here.worktree, commonDir: here.commonDir }, turn: { ...known.turn, start } } });
}

/** Before a tool call, note where it works: away from home, the turn is no longer judged, and a host's turn is visited. */
async function noteToolCall({ root, clock, deadlineAt, sessionId, cwd }) {
  const { sessions } = await readState(root);
  const dir = await realpath(cwd).catch(() => null);
  const mine = sessions[sessionId];
  // Seen here already: at home, or away on a turn no longer judged.
  if (mine !== undefined && mine.where === dir && (atHome(dir, mine) || !mine.turn || mine.turn.away)) return;
  const at = clock.now();
  await publish({ root, clock, deadlineAt, sessionId, visits: atHome(dir, mine) ? null : dir,
    change: known => ({ landed: [], wrote: [], since: at, at, ...known, where: dir,
      ...(known?.turn && !atHome(dir, known) ? { turn: { ...known.turn, away: true } } : {}) }) });
}

export { noteTurnStart, noteToolCall };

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
  let shows;
  for (const item of landed) {
    // The recorded names answer for most landings without asking Git.
    if (!item.files.some(file => changed.has(file))) continue;
    // An older Git cannot show a merge without fetching, so none is asked for there.
    if (!(shows ??= await showsWithoutFetching(here))) return null;
    if (!await offersWork(here, item)) continue;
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
  // A session last seen away from its home, or above its repository, may work anywhere in it.
  const unknown = { commonDir: here.commonDir, worktree: null };
  const places = await Promise.all([...open].map(async ([id, root]) => {
    const { where, home } = state.sessions[id] ?? {};
    // Where Git could not say, nothing is known.
    if (where === null) return null;
    if (within(where, here.worktree)) return here;
    if (where !== undefined) return within(where, home?.checkout) && home.worktree !== undefined ? home : unknown;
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

/**
 * Decide the end of a turn: the text that holds it open, or null when it may end.
 *
 * `openSessions` are the other sessions still present, by id, with the directory
 * each one was opened in. `canHold` is false for a client that cannot continue a
 * turn; its commits still land.
 */
export async function landTurn({ root, clock, deadlineAt, sessionId, cwd, period, turnId = null, openSessions, canHold }) {
  const open = new Map(openSessions.map(item => [item.sessionId, item.checkoutRoot]));
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    const state = await readState(root);
    const mine = state.sessions[sessionId];
    // Without a note of how this turn began at home, nothing here is known to be its work.
    if (!isTurn(mine?.turn, { period, turnId }) || mine.turn.away || mine.turn.start === undefined) return null;
    // A turn that ends in another worktree, or outside Git, ends away from home.
    const here = await readWorktree(cwd, deadlineAt);
    if (here?.worktree !== mine.turn.start.worktree) return null;
    const { text, change, lands } = await decide({ here, state, mine, sessionId, open, canHold, deadlineAt, at: clock.now() });
    // Git was read outside the lock. If a peer landed or visited meanwhile, look again.
    if (await publish({ root, clock, deadlineAt, sessionId, landing: lands, decidedOn: state,
      change: known => ({ ...known, ...change }) }) !== null) return text;
  }
  return null;
}

const NOTHING = { text: null, change: {}, lands: false };

/** What the end of a turn asks for, if anything, and what to remember of it. */
async function decide({ here, state, mine, sessionId, open, canHold, deadlineAt, at }) {
  const { turn } = mine;
  // A detached HEAD has no branch to commit on or to offer. After a visit, a change here can be the guest's.
  if (here.branch === null || turn.visited) return NOTHING;
  const shared = await readShared(here);
  const { written } = await readWritten(here, turn.start.log);
  const wrote = withWritten(mine.wrote, written);
  const own = await readOwnCommits(here, { wrote, shared });
  const holds = canHold && !isSharedBranch(here.branch, shared);
  const fresh = holds && turn.start.uncommitted !== null ? changedSince(turn.start.uncommitted, await readUncommitted(here)) : [];
  if (own.commits.length === 0 && fresh.length === 0) return { ...NOTHING, change: { wrote } };
  const peers = await readPeers({ here, state, open, deadlineAt });
  // Two sessions at home in one worktree: neither one's work can be told from the other's.
  if (peers.inside) return NOTHING;

  if (holds && (fresh.length > 0 || written.length > 0)) {
    const due = await mergeDue({ here, shared, state, sessionId, open, own, uncommitted: fresh });
    // What is still uncommitted after a commit ACC asked for was left out on purpose.
    const asked = turn.askedAt !== undefined && turn.askedAt !== here.head;
    const [request, text] = due !== null ? [`merge ${due.commit}`, mergeText(due, fresh.length > 0)]
      : fresh.length > 0 && !asked && peers.elsewhere ? ["commit", COMMIT_TEXT] : [null, null];
    const total = Object.values(turn.requests).reduce((sum, count) => sum + count, 0);
    if (request !== null && (turn.requests[request] ?? 0) < SAME_REQUEST && total < REQUESTS_PER_TURN) {
      return { text, lands: false, change: { wrote, turn: { ...turn, askedAt: request === "commit" ? here.head : turn.askedAt,
        requests: { ...turn.requests, [request]: (turn.requests[request] ?? 0) + 1 } } } };
    }
  }
  const lands = own.commits.length > 0 && !mine.landed.some(item => item.commit === here.head);
  return { text: null, lands, change: { wrote,
    ...(lands ? { landed: [...mine.landed.filter(item => item.branch !== here.branch || item.commonDir !== here.commonDir),
      { commit: here.head, at, ...own, worktree: here.worktree, branch: here.branch, commonDir: here.commonDir }]
      .slice(-BRANCHES_KEPT) } : {}) } };
}
