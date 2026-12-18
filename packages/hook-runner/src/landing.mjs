import { readFile, realpath } from "node:fs/promises";
import path from "node:path";

import { landingDir, readLandingPeriod, withLandingWriter, writeLandingFile } from "@agents-can-communicate/cli/hook-support";

import { changedSince, contains, countMissing, filesMissingFrom, isSharedBranch, mergeCanStart,
  nearestCheckout, offersWork, readLogEnd, readOwnCommits, readShared, readUncommitted, readWorktree,
  readWritten, showsWithoutFetching } from "./landing-git.mjs";
import { COMMIT_TEXT, mergeText } from "./landing-text.mjs";
import { realDir } from "./landing-writes.mjs";

// Landing: whoever finishes second merges what the first one finished (docs/design/2026-12-16-landing.md).
// ACC only reads Git here; the agent makes every commit and merge. An error ends the turn, as everywhere
// in this package. The runner calls in here only where a person turned landing on.
//
// A session's home is the checkout it worked in when ACC first noted one of its turns. Only a turn that
// stays at home is judged: one that works anywhere else asks for nothing and lands nothing, and neither
// does a turn at a home where another session was when it began, or came during it. `where` is the
// directory a session was last seen in, `writing` the places its last tool call named to write away
// from its home, in the client's turn `writingIn`, and a directory inside a home is at that home, whatever checkout Git or a `.git` there
// says it is in.

// A request is made once a turn: a session that ends again without doing it decided so. All
// requests of one turn together end here.
const REQUESTS_PER_TURN = 4;
const someOf = async (items, test) => { for (const item of items) if (await test(item)) return true; return false; };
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
// Windows names a place in any letter case.
const fold = value => process.platform === "win32" ? value.toLowerCase() : value;
const within = (dir, home) => typeof dir === "string" && typeof home === "string" && (fold(dir) === fold(home)
  || fold(dir).startsWith(fold(home.endsWith(path.sep) ? home : home + path.sep)));
const atHome = (dir, item) => within(dir, item?.home?.checkout);


/**
 * Publish one session's entry, made by `change` from the current one and all others, and return all
 * entries. `visits` are directories this session works in: the turn of every other session at home in
 * one is visited. `decidedOn` is the state a decision was made on, in landing's `period`: if a peer
 * landed since, this session's turn changed or landing was turned off, nothing is written and the
 * answer is null.
 */
async function publish({ root, clock, deadlineAt, sessionId, change, visits = [], landing = false, decidedOn, period }) {
  return withLandingWriter(root, async () => {
    const state = await readState(root);
    const turnIn = ({ sessions }) => JSON.stringify(sessions[sessionId]?.turn);
    if (decidedOn !== undefined && (state.landings !== decidedOn.landings || turnIn(state) !== turnIn(decidedOn)
      || await readLandingPeriod(root) !== period)) return null;
    const oldest = Date.parse(clock.now()) - KEEP_MS;
    const kept = Object.entries(state.sessions).filter(([id, item]) => id !== sessionId && Date.parse(item?.at) >= oldest)
      .map(([id, item]) => [id, visits.some(dir => atHome(dir, item)) ? visited(item) : item]);
    const sessions = { ...Object.fromEntries(kept), [sessionId]: change(state.sessions[sessionId], state.sessions) };
    await writeLandingFile(stateFile(root), { landings: state.landings + (landing ? 1 : 0), sessions });
    return sessions;
  }, { clock, deadlineAt });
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
  const checkout = dir === null ? null : await nearestCheckout(dir);
  const home = mine?.home ?? { checkout };
  const away = !within(dir, home.checkout);
  // A turn away from home is not judged, so whether it is visited needs no list of sessions.
  const open = new Set(away ? [] : (await openSessions()).map(item => item.sessionId));
  const at = clock.now();
  // An open session last seen here, or last writing here, may still run a command here. Where the
  // others are is read under the lock, and the turn of another session at home here is visited, also
  // when this one is at home too.
  const guests = all => Object.entries(all).some(([id, item]) => id !== sessionId && open.has(id)
    && [item?.where, ...item?.writing ?? []].some(place => within(place, home.checkout)));
  await publish({ root, clock, deadlineAt, sessionId, visits: [dir], change: (known, all) => ({
    landed: [], wrote: [], since: at, ...known, at, where: dir, home: known?.home ?? home,
    // A new turn ends the client's turn before it, also one interrupted without an end: its calls are
    // over. Without both ids, nothing tells which turn a write was named in, and it stays.
    writing: turnId !== null && known?.writingIn != null && known.writingIn !== turnId ? [] : known?.writing ?? [],
    turn: { id: turnId, period, at, away, requests: [], visited: guests(all) } }) });
  if (away) return;
  const worktree = await readWorktree(home.checkout, deadlineAt);
  // Git can pass over a directory that only looks like a checkout, such as an empty `.git`. Until Git
  // confirmed a home, the worktree Git finds around it is the home.
  if (worktree === null || worktree.worktree !== home.checkout
    && (home.commonDir !== undefined || !within(home.checkout, worktree.worktree))) return;
  // Where Git widened the home, guests were looked for in less: this turn is not judged, and the next
  // one begins in the whole worktree.
  const start = worktree.worktree === home.checkout
    ? { log: await readLogEnd(worktree), uncommitted: (await readUncommitted(worktree))?.marks ?? null } : undefined;
  await publish({ root, clock, deadlineAt, sessionId, change: known => known?.turn?.at !== at ? known : { ...known,
    home: { checkout: worktree.worktree, commonDir: worktree.commonDir }, turn: { ...known.turn, start } } });
}

/**
 * Before a tool call, note where it works: in its directory and in the files it names to write, where
 * the client tells them. In another session's home, above a home, or where the place cannot be told,
 * the turn is no longer judged, and a host's turn is visited. A place apart from every home, such as a
 * temporary directory, leaves the turn as it was.
 * The places it writes away from home stay noted until its next call: a turn that starts there while
 * the write may still come is visited too. A place that cannot be told is away from every home.
 */
async function noteToolCall({ root, clock, deadlineAt, sessionId, cwd, targets = [], turnId = null }) {
  const { sessions } = await readState(root);
  const dir = await realpath(cwd).catch(() => null);
  const writes = await Promise.all(targets.map(target => dir === null ? null : realDir(dir, target)));
  const mine = sessions[sessionId];
  const writing = writes.filter(place => !atHome(place, mine));
  // Seen here already, writing nowhere else: at home, or away on a turn no longer judged.
  if (mine !== undefined && mine.where === dir && writing.length === 0 && !mine.writing?.length
    && (atHome(dir, mine) || !mine.turn || mine.turn.away)) return;
  const at = clock.now();
  const visits = [dir, ...writes];
  await publish({ root, clock, deadlineAt, sessionId, visits,
    change: (known, all) => ({ landed: [], wrote: [], since: at, at, ...known, where: dir, writing,
      // A call without an id belongs to no turn that is known: the start of its own can have been missed.
      writingIn: turnId,
      ...(known?.turn && !known.turn.away && visits.some(place => place === null || !atHome(place, known) && Object.entries(all)
        .some(([id, item]) => id !== sessionId && atHome(place, item) || within(item?.home?.checkout, place)))
        ? { turn: { ...known.turn, away: true } } : {}) }) });
}

export { noteTurnStart, noteToolCall };

/** The landed commit to merge first, with how many files both sides changed; null when none is due. */
async function mergeDue({ here, shared, own, uncommitted, kept, state, sessionId, open, offered }) {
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
    // The recorded names answer for most landings without asking Git. A merge the session was asked
    // for this turn and declined leaves the next one to offer, unless that one brings the declined
    // commit along under another id.
    if (!item.files.some(file => changed.has(file)) || offered.includes(item.commit)
      || await someOf(offered, async commit => await contains(here, commit, item.commit) && !await contains(here, commit, here.head))) continue;
    // An older Git cannot show a merge without fetching, so none is asked for there.
    if (!(shows ??= await showsWithoutFetching(here))) return null;
    // A merge Git would refuse over what stays uncommitted is none to ask for.
    if (!await offersWork(here, item) || !await mergeCanStart(here, item.commit, kept)) continue;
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
    if (where !== undefined) return within(where, home?.checkout) && home.commonDir !== undefined
      ? { commonDir: home.commonDir, worktree: home.checkout } : unknown;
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
  let began, open;
  // Who else is open is asked only when a decision needs it, and once.
  const openOf = async () => open ??= new Map((await openSessions()).map(item => [item.sessionId, item.checkoutRoot]));
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    const state = await readState(root);
    const mine = state.sessions[sessionId];
    // At a turn's end its tool calls are over: what they named to write elsewhere is written, also
    // where the turn's start was not noted. Only an end that names the write's turn tells that: a write
    // whose turn is not known stays until the session's next tool call, as an end could come late.
    const named = mine?.writingIn ?? null;
    if (attempt === 0 && mine?.writing?.length > 0 && named !== null && named === turnId) {
      const pending = ({ writing, writingIn }) => JSON.stringify([writing, writingIn]);
      await publish({ root, clock, deadlineAt, sessionId, change: known => known === undefined
        || pending(known) !== pending(mine) ? known : { ...known, writing: [] } });
    }
    // Without a note of how this turn began at home, nothing here is known to be its work. A turn
    // that began since this end was first looked at is the next one: a hook can come without an id.
    began ??= mine?.turn?.at;
    if (!isTurn(mine?.turn, { period, turnId }) || mine.turn.at !== began || mine.turn.away
      || mine.turn.start === undefined) return null;
    // A turn that ends in another worktree, or outside Git, ends away from home.
    const here = await readWorktree(cwd, deadlineAt);
    if (here?.worktree !== mine.home.checkout) return null;
    const { text, change, lands } = await decide({ here, state, mine, sessionId, openOf, canHold, deadlineAt, at: clock.now() });
    // Git was read outside the lock. If a peer landed or visited meanwhile, look again. A turn
    // allowed to end is over: a later end without a start of its own is not judged by it.
    if (await publish({ root, clock, deadlineAt, sessionId, landing: lands, decidedOn: state, period,
      change: known => ({ ...known, ...change, ...(text === null ? { turn: null } : {}) }) }) !== null) return text;
    if (await readLandingPeriod(root) !== period) return null;
  }
  return null;
}

const NOTHING = { text: null, change: {}, lands: false };

/** What the end of a turn asks for, if anything, and what to remember of it. */
async function decide({ here, state, mine, sessionId, openOf, canHold, deadlineAt, at }) {
  const { turn } = mine;
  // A detached HEAD has no branch to commit on or to offer. After a visit, a change here can be the guest's.
  if (here.branch === null || turn.visited) return NOTHING;
  const shared = await readShared(here);
  const written = await readWritten(here, turn.start.log);
  const wrote = withWritten(mine.wrote, written);
  const own = await readOwnCommits(here, { wrote, shared });
  const holds = canHold && !isSharedBranch(here.branch, shared);
  const dirty = holds ? await readUncommitted(here) : null;
  const fresh = turn.start.uncommitted !== null ? changedSince(turn.start.uncommitted, dirty?.marks ?? null) : [];
  if (own.commits.length === 0 && fresh.length === 0) return { ...NOTHING, change: { wrote } };
  const open = await openOf();
  const peers = await readPeers({ here, state, open, deadlineAt });
  // Two sessions at home in one worktree: neither one's work can be told from the other's.
  if (peers.inside) return NOTHING;

  // One record for each hold of the turn: whether it asked for a commit, and which merge.
  if (holds && (fresh.length > 0 || written.length > 0) && turn.requests.length < REQUESTS_PER_TURN) {
    // What is still uncommitted after the commit ACC asked for was left out on purpose.
    const commit = fresh.length > 0 && !turn.requests.some(hold => hold.commit);
    const offered = turn.requests.flatMap(hold => hold.merge ?? []);
    // Files the session is not asked to commit stay as they are.
    const kept = dirty === null ? null : new Set(Object.keys(dirty.marks).filter(file => !(commit && fresh.includes(file))));
    // Git starts no merge while anything stays staged.
    const due = kept === null || dirty.staged.some(file => kept.has(file)) ? null
      : await mergeDue({ here, shared, state, sessionId, open, own, uncommitted: commit ? fresh : [], kept, offered });
    if (due !== null || (commit && peers.elsewhere)) {
      // The turn's commits become the session's only when the turn is allowed to end.
      return { text: due !== null ? mergeText(due, commit) : COMMIT_TEXT, lands: false, change: { turn: { ...turn,
        requests: [...turn.requests, { commit, merge: due?.commit }] } } };
    }
  }
  const lands = own.commits.length > 0 && !mine.landed.some(item => item.commit === here.head);
  return { text: null, lands, change: { wrote,
    ...(lands ? { landed: [...mine.landed.filter(item => item.branch !== here.branch || item.commonDir !== here.commonDir),
      { commit: here.head, at, ...own, worktree: here.worktree, branch: here.branch, commonDir: here.commonDir }]
      .slice(-BRANCHES_KEPT) } : {}) } };
}
