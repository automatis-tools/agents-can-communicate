import { readFile } from "node:fs/promises";
import path from "node:path";

import { landingDir, writeLandingFile } from "@agents-can-communicate/cli/hook-support";
import { withWriterMutex } from "@agents-can-communicate/storage-filesystem";

import { changedSince, countMissing, filesMissingFrom, isSharedBranch, nearestCheckout, offersWork, readLogEnd,
  readOwnCommits, readShared, readUncommitted, readWorktree, readWritten } from "./landing-git.mjs";

// Landing: whoever finishes second merges what the first one finished
// (docs/design/2026-12-16-landing.md). ACC only reads Git here; the agent makes
// every commit and merge. An error ends the turn, as everywhere in this package.
// The runner calls in here only where a person turned landing on.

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

// What a turn noted of a worktree no longer tells its work from a guest's, and stays so
// when the guest has left: only the next turn's note can.
const withVisit = (item, worktree) => item?.turn?.worktrees?.[worktree] === undefined ? item
  : { ...item, turn: { ...item.turn, worktrees: { ...item.turn.worktrees,
    [worktree]: { ...item.turn.worktrees[worktree], visited: true } } } };

/**
 * Publish one session's entry, made by `change` from the current one, and return all
 * entries. `decidedOn` is the state it was decided on: if a peer landed since, or came into
 * a worktree of this turn, nothing is written and the answer is null.
 * `comesTo` is the worktree this session comes to, for the other sessions' turns there.
 */
async function publish({ root, clock, deadlineAt, sessionId, change, comesTo, landing = false, decidedOn }) {
  return withWriterMutex({ locks: path.join(landingDir(root), "locks") },
    { root, clock, deadlineAt }, async () => {
      const state = await readState(root);
      const turnIn = ({ sessions }) => JSON.stringify(sessions[sessionId]?.turn);
      if (decidedOn !== undefined && (state.landings !== decidedOn.landings || turnIn(state) !== turnIn(decidedOn))) return null;
      const oldest = Date.parse(clock.now()) - KEEP_MS;
      const kept = Object.entries(state.sessions).filter(([id, item]) => id !== sessionId && Date.parse(item?.at) >= oldest)
        .map(([id, item]) => [id, withVisit(item, comesTo)]);
      const sessions = { ...Object.fromEntries(kept), [sessionId]: change(state.sessions[sessionId]) };
      await writeLandingFile(stateFile(root), { landings: state.landings + (landing ? 1 : 0), sessions });
      return sessions;
    });
}

// The entry of a session that ACC notes for the first time.
const NEW = { landed: [], wrote: [], turn: null };

// A start that was noted for another turn says nothing about this one. No start is noted
// while landing is off, so one from before that is of another turn. While it is on, two ids
// can tell; a hook may come without one.
const isTurn = (turn, { period, turnId }) => Boolean(turn) && turn.period === period
  && (turnId === null || turn.id === null || turn.id === turnId);

const withWritten = (wrote, written) => written.length === 0 ? wrote
  : [...new Set([...wrote, ...written])].slice(-COMMITS_KEPT);

// Where a session works and since which `on` ACC knows it. `checkout` is known before Git
// answers; until it does, the period is null and `from` is the last sure worktree (null outside Git).
const placeOf = (here, { period, checkout, from }) => ({ period, checkout,
  worktree: here?.worktree ?? null, commonDir: here?.commonDir ?? null, ...(from ? { from } : {}) });
const sureWorktree = place => (place?.period === null ? place.from : place?.worktree) ?? null;

// An open session that was here when this one came may still run a command, and may end without
// another hook. One that comes later marks this session's note itself.
async function hasGuest({ sessionId, worktree, sessions, openSessions }) {
  const last = Object.entries(sessions).filter(([id, { place }]) => id !== sessionId
    && (place?.checkout === worktree || place?.worktree === worktree));
  if (last.length === 0) return false;
  const open = new Set((await openSessions()).map(item => item.sessionId));
  return last.some(([id]) => open.has(id));
}

/**
 * Note the worktree a session comes to, with what `turn` finds there. The note is begun
 * under the lock before Git is read, so no guest is missed meanwhile. One that is not
 * finished, because Git or the store did not answer, has no `log`, and nothing is asked on it.
 */
async function noteArrival({ root, clock, deadlineAt, sessionId, cwd, checkout, period, turn, begins = false, from, openSessions }) {
  const at = clock.now();
  const arrive = (worktree, here, starts) => publish({ root, clock, deadlineAt, sessionId, comesTo: worktree, change: known => {
    const entry = { ...NEW, since: at, at, ...known, ...(starts ? { at, turn } : {}) };
    const place = known?.place && known.place.checkout === checkout && (here === null || known.place.worktree === worktree)
      ? known.place : placeOf(here, { period: null, checkout, from: sureWorktree(known?.place) });
    return { ...entry, place, ...(turn === null || worktree === null ? {} : { turn: { ...entry.turn,
      worktrees: { [worktree]: { visited: false }, ...entry.turn.worktrees } } }) };
  } });
  let sessions = await arrive(checkout ?? null, null, begins);
  const here = checkout === null ? null : await readWorktree(cwd, deadlineAt);
  const worktree = here?.worktree ?? null;
  // Git can pass over a directory that only looks like a checkout.
  if (worktree !== null && worktree !== checkout) sessions = await arrive(worktree, here, false);
  const known = turn?.worktrees[worktree];
  let item = null;
  if (turn !== null && here !== null && known?.log === undefined) {
    // This turn is here for the first time: what is here is somebody else's. A guest is looked
    // for first: what one that has ended by now did is done, so the files read next hold it.
    const visited = await hasGuest({ sessionId, worktree, sessions, openSessions });
    item = { log: await readLogEnd(here), uncommitted: await readUncommitted(here), wrote: false, ...(visited ? { visited } : {}) };
  } else if (known !== undefined && from !== worktree) item = { log: await readLogEnd(here) };
  await publish({ root, clock, deadlineAt, sessionId, change: entry => {
    if (turn !== null && entry?.turn?.at !== turn.at) return entry;
    const moved = { ...entry, place: placeOf(here, { period, checkout }) }, noted = entry.turn?.worktrees[worktree];
    // A hook that ran beside this one finished the note, and its tool may have worked here since.
    if (item === null || noted?.arrivals !== known?.arrivals) return moved;
    return { ...moved, turn: { ...entry.turn, worktrees: { ...entry.turn.worktrees,
      [worktree]: { ...noted, ...item, arrivals: (noted.arrivals ?? 0) + 1 } } } };
  } });
}

/**
 * Note where a turn starts, so its end can tell this session's work from what
 * the user, a peer or an earlier turn had left in the worktree. A message that joins
 * the running turn starts none: what this turn did before it stays the session's.
 */
export async function noteTurnStart({ turnId = null, ...note }) {
  const { root, clock, sessionId, cwd, period } = note;
  const mine = (await readState(root)).sessions[sessionId];
  if (turnId !== null && mine?.turn?.id === turnId && mine.turn.period === period) return noteToolCall({ ...note, turnId });
  const turn = { id: turnId, period, at: clock.now(), worktrees: {}, requests: {} };
  await noteArrival({ ...note, turn, begins: true, checkout: await nearestCheckout(cwd).catch(() => undefined) });
}

/**
 * Before a tool call, note what the calls before it committed, and the worktree it
 * moved to. A turn that the user interrupts runs no hook at its end: what was noted
 * here is the session's, and what came later can be the user's. What a worktree holds
 * before the session's first call there, or gains while it is away, is somebody else's.
 * Where it works is noted for its peers also when this turn's start is not known.
 */
export async function noteToolCall({ turnId = null, ...note }) {
  const { root, clock, deadlineAt, sessionId, cwd, period } = note;
  const mine = (await readState(root)).sessions[sessionId];
  const turn = isTurn(mine?.turn, { period, turnId }) ? mine.turn : null;
  const place = mine?.place;
  // While another hook still looks where the session goes, the next one counts the commits.
  const before = place?.period === null ? undefined : turn?.worktrees[place?.worktree];
  if (before?.log !== undefined) {
    const { log, written } = await readWritten({ worktree: place.worktree, deadlineAt }, before.log);
    if (log.last !== before.log.last || log.alike !== before.log.alike) {
      await publish({ root, clock, deadlineAt, sessionId, change: known => known?.turn?.at !== turn.at ? known
        : { ...known, wrote: withWritten(known.wrote, written), turn: { ...known.turn, worktrees: { ...known.turn.worktrees,
          [place.worktree]: { ...known.turn.worktrees[place.worktree], log, ...(written.length > 0 ? { wrote: true } : {}) } } } } });
    }
  }
  const checkout = await nearestCheckout(cwd);
  if (place?.period === period && place.checkout === checkout) {
    const worktree = place.worktree === checkout ? checkout : (await readWorktree(cwd, deadlineAt))?.worktree ?? null;
    if (worktree === place.worktree && (worktree === null || turn === null || turn.worktrees[worktree]?.log !== undefined)) return;
  }
  await noteArrival({ ...note, turn, checkout, from: sureWorktree(place) });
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
async function readPeers({ here, state, open, period, deadlineAt }) {
  // A session opened above its repository works in a place ACC has not seen yet.
  const unknown = { commonDir: here.commonDir, worktree: null };
  const places = await Promise.all([...open].map(async ([id, root]) => {
    // Where it was last seen; before that, where it was opened.
    const place = state.sessions[id]?.place;
    if (place !== undefined) {
      // On its way, or last seen before landing was off: it may work anywhere by now.
      if (place.period !== period) return null;
      return place.worktree === null ? unknown : place;
    }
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
    + `${uncommitted ? "commit your work on your branch. " : ""}Read first all that this merge brings, which can be more `
    + `than that commit: git diff --no-ext-diff --no-textconv --submodule=short HEAD...${commit}. `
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
export async function landTurn({ root, clock, deadlineAt, sessionId, cwd, period, turnId = null, openSessions, canHold }) {
  const open = new Map(openSessions.map(item => [item.sessionId, item.checkoutRoot]));
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    const state = await readState(root);
    const mine = state.sessions[sessionId];
    // Without a note of how this turn began, nothing here is known to be its work.
    if (!isTurn(mine?.turn, { period, turnId })) return null;
    const here = await readWorktree(cwd, deadlineAt);
    const { text, change, lands } = await decide({ here, state, mine, sessionId, open, canHold, period, deadlineAt, at: clock.now() });
    // Git was read outside the lock. If a peer landed or came here meanwhile, look again.
    if (await publish({ root, clock, deadlineAt, sessionId, landing: lands, decidedOn: state,
      change: known => ({ ...known, ...change }) }) !== null) return text;
  }
  return null;
}

/** What the end of a turn asks for, if anything, and what to remember of it. */
async function decide({ here, state, mine, sessionId, open, canHold, period, deadlineAt, at }) {
  const { turn } = mine;
  // A detached HEAD has no branch to commit on or to offer. In a worktree ACC did
  // not see the session in, nothing tells its work from anybody else's.
  const before = turn.worktrees[here?.worktree];
  if (before?.log === undefined || here.branch === null) return { text: null, change: {}, lands: false };
  const shared = await readShared(here);
  const { written } = await readWritten(here, before.log);
  const wrote = withWritten(mine.wrote, written);
  const own = await readOwnCommits(here, { wrote, shared });

  let request = null, text = null;
  // A peer worked in this worktree since the turn's note: a change here can be the peer's.
  const holds = canHold && !before.visited && !isSharedBranch(here.branch, shared);
  const fresh = holds && before.uncommitted !== null ? changedSince(before.uncommitted, await readUncommitted(here)) : [];
  if (holds && (fresh.length > 0 || own.commits.length > 0 && (before.wrote || written.length > 0))) {
    const peers = await readPeers({ here, state, open, period, deadlineAt });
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
  return { text: null, lands, change: { wrote,
    ...(lands ? { landed: [...mine.landed.filter(item => item.branch !== here.branch || item.commonDir !== here.commonDir),
      { commit: here.head, at, ...own, worktree: here.worktree, branch: here.branch, commonDir: here.commonDir }]
      .slice(-BRANCHES_KEPT) } : {}) } };
}
