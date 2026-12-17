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
const withVisit = (item, visits) => !visits.some(worktree => item?.turn?.worktrees?.[worktree]) ? item
  : { ...item, turn: { ...item.turn, worktrees: Object.fromEntries(Object.entries(item.turn.worktrees)
    .map(([worktree, noted]) => [worktree, visits.includes(worktree) ? { ...noted, visited: true } : noted])) } };

/**
 * Publish one session's entry, made by `change` from the current one, and return all
 * entries. `decidedOn` is the state it was decided on: if a peer landed since, or came into
 * a worktree of this turn, nothing is written and the answer is null.
 * `visits` are the worktrees this session acts in, for the other sessions' turns there.
 */
async function publish({ root, clock, deadlineAt, sessionId, change, visits = [], landing = false, decidedOn }) {
  return withWriterMutex({ locks: path.join(landingDir(root), "locks") },
    { root, clock, deadlineAt }, async () => {
      const state = await readState(root);
      const turnIn = ({ sessions }) => JSON.stringify(sessions[sessionId]?.turn);
      if (decidedOn !== undefined && (state.landings !== decidedOn.landings || turnIn(state) !== turnIn(decidedOn))) return null;
      const oldest = Date.parse(clock.now()) - KEEP_MS;
      const kept = Object.entries(state.sessions).filter(([id, item]) => id !== sessionId && Date.parse(item?.at) >= oldest)
        .map(([id, item]) => [id, withVisit(item, visits)]);
      const sessions = { ...Object.fromEntries(kept), [sessionId]: change(state.sessions[sessionId]) };
      await writeLandingFile(stateFile(root), { landings: state.landings + (landing ? 1 : 0), sessions });
      return sessions;
    });
}

// The entry of a session that ACC notes for the first time.
const NEW = { landed: [], wrote: [], turn: null };

// A worktree as this turn first saw it. What is uncommitted there is somebody else's,
// and so is every commit in HEAD's log up to its present end.
const seen = async here => ({ log: await readLogEnd(here), uncommitted: await readUncommitted(here), wrote: false, visited: false });

// A start that was noted for another turn says nothing about this one. No start is noted
// while landing is off, so one from before that is of another turn. While it is on, two ids
// can tell; a hook may come without one.
const isTurn = (turn, { period, turnId }) => Boolean(turn) && turn.period === period
  && (turnId === null || turn.id === null || turn.id === turnId);

const withWritten = (wrote, written) => written.length === 0 ? wrote
  : [...new Set([...wrote, ...written])].slice(-COMMITS_KEPT);

// Where a session works and since which `on` ACC knows it. `checkout` is known before Git
// answers; until it does, the period is null. The worktree is null outside Git.
const placeOf = (here, { period, checkout }) => ({ period, checkout,
  worktree: here?.worktree ?? null, commonDir: here?.commonDir ?? null });
const towards = (place, checkout) => place?.checkout === checkout ? place : placeOf(null, { period: null, checkout });

// Called when this turn's note of the worktree is written: who comes later marks it. A guest
// that is there already may still run a command, and may end without another hook.
async function noteGuests({ worktree, sessions, openSessions, ...note }) {
  const last = Object.entries(sessions).filter(([id, item]) => id !== note.sessionId && item.place?.checkout === worktree);
  if (last.length === 0) return;
  const open = new Set((await openSessions()).map(item => item.sessionId));
  if (last.some(([id]) => open.has(id))) await publish({ ...note, change: known => withVisit(known, [worktree]) });
}

/**
 * Note where a turn starts, so its end can tell this session's work from what
 * the user, a peer or an earlier turn had left in the worktree. A message that joins
 * the running turn starts none: what this turn did before it stays the session's.
 */
export async function noteTurnStart({ root, clock, deadlineAt, sessionId, cwd, period, turnId = null, openSessions }) {
  const mine = (await readState(root)).sessions[sessionId];
  if (turnId !== null && mine?.turn?.id === turnId && mine.turn.period === period) {
    return noteToolCall({ root, clock, deadlineAt, sessionId, cwd, period, turnId, openSessions });
  }
  const note = { root, clock, sessionId, deadlineAt };
  const at = clock.now();
  const checkout = await nearestCheckout(cwd).catch(() => null);
  // The last turn's note goes first: should Git not answer, this turn has none.
  await publish({ ...note, visits: [mine?.place?.worktree, checkout],
    change: known => ({ ...NEW, since: at, ...known, at, place: towards(known?.place, checkout), turn: null }) });
  const here = await readWorktree(cwd, deadlineAt);
  const worktrees = here === null ? {} : { [here.worktree]: await seen(here) };
  const sessions = await publish({ ...note, change: known => ({ ...known, place: placeOf(here, { period, checkout }),
    turn: { id: turnId, period, at, worktrees, requests: {} } }) });
  if (here !== null) await noteGuests({ ...note, worktree: here.worktree, sessions, openSessions });
}

/**
 * Before a tool call, note what the calls before it committed, and the worktree it
 * moved to. A turn that the user interrupts runs no hook at its end: what was noted
 * here is the session's, and what came later can be the user's. What a worktree holds
 * before the session's first call there, or gains while it is away, is somebody else's.
 * Where it works is noted for its peers also when this turn's start is not known.
 */
export async function noteToolCall({ root, clock, deadlineAt, sessionId, cwd, period, turnId = null, openSessions }) {
  const { sessions } = await readState(root);
  const mine = sessions[sessionId];
  const turn = isTurn(mine?.turn, { period, turnId }) ? mine.turn : null;
  const at = clock.now();
  // `worktree` and `item` are what this turn now knows of one worktree.
  const change = ({ worktree, item, written = [], visits, place }) => publish({ root, clock, sessionId, deadlineAt, visits,
    change: known => known?.turn?.at !== mine?.turn?.at ? known : { ...NEW, since: at, at, ...known, ...(place ? { place } : {}),
      ...(item ? { wrote: withWritten(known.wrote, written), turn: { ...known.turn, worktrees: { ...known.turn.worktrees,
        [worktree]: { ...known.turn.worktrees[worktree], ...item } } } } : {}) } });
  const checkout = await nearestCheckout(cwd);
  const visits = [mine?.place?.worktree, checkout].filter(worktree => Object.entries(sessions)
    .some(([id, item]) => id !== sessionId && item?.turn?.worktrees?.[worktree]?.visited === false));
  if (visits.length > 0 || mine?.place?.checkout !== checkout) await change({ visits, place: towards(mine?.place, checkout) });
  const before = turn?.worktrees[mine.place?.worktree];
  if (before !== undefined) {
    const { worktree } = mine.place;
    const { log, written } = await readWritten({ worktree, deadlineAt }, before.log);
    if (log.last !== before.log.last || log.alike !== before.log.alike) {
      await change({ worktree, item: { log, ...(written.length > 0 ? { wrote: true } : {}) }, written });
    }
  }
  const isNoted = worktree => mine?.place?.period === period && mine.place.worktree === worktree
    && (turn === null || worktree === null || turn.worktrees[worktree] !== undefined);
  if (isNoted(checkout)) return;
  const here = checkout === null ? null : await readWorktree(cwd, deadlineAt);
  const worktree = here?.worktree ?? null;
  if (isNoted(worktree) && mine.place.checkout === checkout) return;
  const isNew = turn !== null && here !== null && turn.worktrees[worktree] === undefined;
  const item = turn === null || here === null ? null : isNew ? await seen(here) : { log: await readLogEnd(here) };
  const noted = await change({ worktree, item, place: placeOf(here, { period, checkout }) });
  if (isNew) await noteGuests({ root, clock, deadlineAt, sessionId, worktree, sessions: noted, openSessions });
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
      if (place.checkout === here.worktree) return here;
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
  if (!before || here.branch === null) return { text: null, change: {}, lands: false };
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
