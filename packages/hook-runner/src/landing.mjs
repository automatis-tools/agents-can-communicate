import { realpath } from "node:fs/promises";
import path from "node:path";

import { landingStateFile, readLandingPeriod, readLandingState, withLandingWriter,
  writeLandingFile } from "@agents-can-communicate/cli/hook-support";

import { checksOf, decide } from "./landing-decide.mjs";
import { nearestCheckout, readWorktree } from "./landing-git.mjs";
import { CHECKED_KEPT, entryOf, homeOf, isIn, keepLandings, keptOf, marksOf, measure, placeAt, placeIn, rememberPlace,
  visitedIn,
  sameOrder, shareOf, unique,
  samePlace, startOf } from "./landing-places.mjs";
import { realDir } from "./landing-writes.mjs";

// Landing: sessions that work on one repository at the same time finish with branches that merge
// (docs/design/2026-12-16-landing.md, docs/design/2026-12-20-landing-parent-folders.md). ACC only reads
// Git here; the agent makes every commit. An error ends the turn, as everywhere in this package. The
// runner calls in here only where a person turned landing on.
//
// A session's places are the worktrees it works in (landing-places.mjs). A turn keeps, for each place
// it came to, where that place stood when it came: its start. At the turn's end each place with a
// start is judged, unless another open session worked there meanwhile: then it is visited. `where` is
// the directory a session was last seen in and `whereIn` its place, `writing` the places its last tool
// call named to write, in the client's turn `writingIn`, and `places` its places in its last turns.

const KEEP_MS = 30 * 24 * 3_600_000;
const TRIES = 5;

export async function readState(root) {
  const value = await readLandingState(root);
  const sessions = value?.sessions !== null && typeof value?.sessions === "object" ? value.sessions : {};
  return { landings: Number.isSafeInteger(value?.landings) ? value.landings : 0,
    sessions: Object.fromEntries(Object.entries(sessions).map(([id, item]) => [id, entryOf(item)])) };
}

/**
 * Publish one session's entry, made by `change` from the current one and all others, and return all
 * entries. `visits` are the places this session works in: every other session's turn is visited there.
 * `decidedOn` is the state a decision was made on, in landing's `period`: if a peer landed since, this
 * session's turn changed or landing was turned off, nothing is written and the answer is null.
 */
async function publish({ root, clock, deadlineAt, sessionId, change, visits = [], landing = false, decidedOn, period }) {
  return withLandingWriter(root, async () => {
    const state = await readState(root);
    const turnIn = ({ sessions }) => JSON.stringify(sessions[sessionId]?.turn);
    if (decidedOn !== undefined && (state.landings !== decidedOn.landings || turnIn(state) !== turnIn(decidedOn)
      || await readLandingPeriod(root) !== period)) return null;
    const oldest = Date.parse(clock.now()) - KEEP_MS;
    const kept = Object.entries(state.sessions).filter(([id, item]) => id !== sessionId && Date.parse(item?.at) >= oldest)
      .map(([id, item]) => [id, visitedIn(item, visits)]);
    const sessions = { ...Object.fromEntries(kept), [sessionId]: change(state.sessions[sessionId], state.sessions) };
    await writeLandingFile(landingStateFile(root), { landings: state.landings + (landing ? 1 : 0), sessions });
    return sessions;
  }, { clock, deadlineAt });
}

/** Note that the session was told how to say its branch is ready, or that a new context has to be told again. */
export const noteHinted = ({ root, clock, deadlineAt, sessionId, hinted }) => publish({ root, clock, deadlineAt, sessionId,
  change: entry => entry === undefined ? entry : { ...entry, hinted } });

// A start that was noted for another turn says nothing about this one. No start is noted
// while landing is off, so one from before that is of another turn. While it is on, two ids
// can tell; a hook may come without one.
const isTurn = (turn, { period, turnId }) => Boolean(turn) && turn.period === period
  && (turnId === null || turn.id === null || turn.id === turnId);

// A tool call of a turn whose start went unnoted notes it: one of a turn that is not this session's noted turn,
// not one that a newer turn or an end has replaced, and whose hook began after the noted turn's hook began.
// Without ids, only a session with no turn of this time.
const ENDED_KEPT = 8;
// The other sessions that were open when a turn began: work of one that ended since is still of this session's time.
const MET_KEPT = 64;
const startMissed = (entry, turnKey, calledAt) => !isTurn(entry?.turn, turnKey)
  && !(turnKey.turnId !== null && (entry?.ended ?? []).includes(turnKey.turnId))
  && !(entry?.turn && calledAt !== undefined && Date.parse(calledAt) <= Date.parse(entry.turn.began ?? entry.turn.at));
// The turn a new turn or an end replaces: a late call of it starts nothing.
const endedOf = (entry, next = null) => entry?.turn?.id == null || entry.turn.id === next ? entry?.ended
  : [...(entry.ended ?? []).filter(id => id !== entry.turn.id), entry.turn.id].slice(-ENDED_KEPT);

// Whether another open session works in `worktree`: a change there can be its.
const hasGuest = (all, sessionId, open, worktree) => Object.entries(all)
  .some(([id, item]) => id !== sessionId && open.has(id) && isIn(item, worktree));

/**
 * Note where a turn starts, so its end can tell this session's work from what the user, a peer or an
 * earlier turn had left in its places. Its places are the worktree it starts in and the session's recent
 * places, which the turn only measures: a turn that only commits from the shell is still seen there. The
 * turn is noted before Git is read, with the start worktree as its nearest `.git` names it: an end that
 * comes before the note of Git is finished asks for nothing. The start worktree is measured first and on
 * its own, so a slow recent place loses only its own start. A message that joins the running turn starts none.
 */
async function noteTurnStart({ turnId = null, recovering = false, ...note }) {
  const { root, clock, deadlineAt, sessionId, cwd, period, openSessions } = note;
  const { sessions } = await readState(root);
  const mine = sessions[sessionId];
  if (!recovering && turnId !== null && mine?.turn?.id === turnId && mine.turn.period === period) return noteToolCall(note);
  const dir = await realpath(cwd).catch(() => null);
  const checkout = dir === null ? null : await nearestCheckout(dir);
  const recent = mine?.places ?? [];
  const known = placeIn(recent, checkout);
  // Until Git said where it is, the start directory is in the worktree its nearest `.git` names.
  const first = checkout === null ? null : keptOf(known ?? { worktree: checkout, commonDir: null });
  const measured = recent.filter(place => place !== known).map(keptOf);
  // A turn with no place to judge needs no list of sessions.
  const open = new Set(first === null && measured.length === 0 ? [] : (await openSessions()).map(item => item.sessionId));
  const at = clock.now();
  // Another open session that works in a place makes it visited, also when it comes later. Only the
  // start worktree is where this session works now: the turn of a peer there is visited.
  await publish({ root, clock, deadlineAt, sessionId, visits: first === null ? [] : [first.worktree],
    // A start noted at a tool call leaves a turn of this time noted meanwhile.
    change: (entry, all) => recovering && !startMissed(entry, { period, turnId }, note.calledAt) ? entry : ({ landed: [], wrote: [],
      since: at, places: [], checked: [], ...entry, at, where: dir, ended: endedOf(entry, turnId),
      met: [...new Set([...entry?.met ?? [], ...open])].slice(-MET_KEPT),
      whereIn: first?.worktree ?? null,
      // A new turn ends the client's turn before it, also one interrupted without an end: its calls are
      // over. Without both ids, nothing tells which turn a write was named in, and it stays.
      writing: turnId !== null && entry?.writingIn != null && entry.writingIn !== turnId ? [] : entry?.writing ?? [],
      // When the hook that noted the turn began: a call whose hook began before it is of an earlier turn.
      turn: { id: turnId, period, at, began: note.calledAt ?? at, requests: [], places: [...first ? [first] : [], ...measured].map(place =>
        ({ ...place, visited: hasGuest(all, sessionId, open, place.worktree), measured: place !== first })) } }) });
  const seen = {};
  // Each set of starts goes in as Git gave it; a turn begun since keeps its own. Where Git found the
  // start worktree, the session is there and it is its newest place.
  const settle = (found, visits = [], start = null) => publish({ root, clock, deadlineAt, sessionId, visits, change: entry => {
    if (entry?.turn?.at !== at) return entry;
    let places = entry.turn.places;
    for (const { place, real, start } of found) {
      const noted = placeIn(places, place.worktree);
      places = places.filter(item => item !== noted);
      if (real === null || placeIn(places, real.worktree) !== undefined) continue;
      places = [...places, { ...noted, ...real, start }];
    }
    places = entry.turn.places.flatMap(item => placeIn(places, item.worktree) ?? []) // the order stays
      .concat(places.filter(item => placeIn(entry.turn.places, item.worktree) === undefined));
    const lost = found.filter(item => item.gone).map(item => item.place.worktree);
    const kept = entry.places.filter(place => !lost.some(worktree => samePlace(worktree, place.worktree)));
    const recent = start === null ? kept : rememberPlace(kept, start);
    return { ...entry, ...start === null ? {} : { whereIn: start.worktree }, places: recent, home: homeOf(entry, recent),
      turn: { ...entry.turn, places } };
  } });
  if (first !== null) {
    const [found] = await measure([first], seen, deadlineAt);
    // Where Git found the start worktree to be another than its nearest `.git` names, this session works
    // there: the turn of a peer there is visited.
    const moved = found.real === null || samePlace(found.real.worktree, first.worktree) ? [] : [found.real.worktree];
    await settle([found], moved, found.real);
  }
  // A place the turn only measures needs its log alone; its files are read when the turn comes there.
  if (measured.length > 0) await settle(await measure(measured, seen, shareOf(deadlineAt), { files: false }));
}

/**
 * Before a tool call, note where it works: the place of its directory and of each file it names to
 * write, where the client tells them. Where it is goes in first, as the nearest `.git` names it, and so
 * does each place the turn comes to now: a peer that works there while Git is asked makes it visited. Such
 * a place gets its start then, before the tool runs. A place the turn only measured becomes one it worked
 * in, with its uncommitted files as they are now. In a place where another open session works, the turn
 * is visited. A directory in no place leaves the turn as it was. The places it writes stay noted until
 * its next call: a turn that comes there while the write may still come is visited too.
 */
async function noteToolCall(call) {
  const { root, clock, deadlineAt, sessionId, cwd, targets = [], turnId = null, period = null, calledAt, openSessions } = call;
  let { sessions } = await readState(root);
  // A turn whose start went unnoted (its first hook ran out of time) is noted at its next tool call, before the
  // tool runs: what an earlier unnoted call changed counts as found at the start. Unnoted, its end asks nothing.
  // A late call of an earlier turn never replaces a newer one.
  if (period !== null && startMissed(sessions[sessionId], { period, turnId }, calledAt)) {
    await noteTurnStart({ ...call, recovering: true });
    ({ sessions } = await readState(root));
  }
  const mine = sessions[sessionId];
  const dir = await realpath(cwd).catch(() => null);
  const writes = await Promise.all(targets.map(target => dir === null ? null : realDir(dir, target)));
  const current = mine?.turn ?? null;
  const worked = worktree => { const place = placeIn(current?.places, worktree); return place !== undefined && !place.measured && !place.pending; };
  // Seen here already, writing nowhere: nothing new to note.
  if (mine !== undefined && mine.where === dir && writes.length === 0 && !mine.writing?.length
    && (current === null || mine.whereIn === null || worked(mine.whereIn))) return;
  const known = [...current?.places ?? [], ...mine?.places ?? []];
  const named = await Promise.all([dir, ...writes].map(async item => {
    const checkout = typeof item === "string" ? await nearestCheckout(item) : null;
    if (checkout === null) return null;
    const match = placeIn(known, checkout);
    return match === undefined ? { worktree: checkout, commonDir: null, asked: true } : keptOf(match);
  }));
  const ofTurn = entry => entry?.turn != null && current !== null && entry.turn.at === current.at;
  // A place noted while Git did not answer is measured again at the next call there.
  const coming = unique(named.filter(place => {
    const noted = place === null || current === null ? null : placeIn(current.places, place.worktree);
    return noted !== null && (noted === undefined || noted.pending === true);
  }));
  const open = coming.length === 0 ? new Set() : new Set((await openSessions?.() ?? []).map(item => item.sessionId));
  const note = (places, change) => publish({ root, clock, deadlineAt, sessionId,
    visits: places.filter(Boolean).map(place => place.worktree), change: (entry, all) => {
      const known = entry ?? { landed: [], wrote: [], since: clock.now(), places: [], checked: [], turn: null };
      return change({ ...known, at: clock.now(), where: dir, whereIn: places[0]?.worktree ?? null,
        writing: places.slice(1).filter(Boolean).map(place => place.worktree),
        // A call without an id belongs to no turn that is known: the start of its own can have been missed.
        writingIn: turnId }, all);
    } });
  // A place the turn comes to has no start yet, and is not judged without one.
  await note(named, (entry, all) => !ofTurn(entry) ? entry : { ...entry, turn: { ...entry.turn, places: [
    ...entry.turn.places, ...coming.filter(place => !placeIn(entry.turn.places, place.worktree)).map(place =>
      ({ worktree: place.worktree, commonDir: place.commonDir, visited: hasGuest(all, sessionId, open, place.worktree),
        start: null, pending: true }))] } });
  const seen = {};
  const share = shareOf(deadlineAt);
  const hereOf = async place => place.here ?? (await placeAt(place.worktree, seen, share).catch(() => null))?.here ?? null;
  // A place's start now: with a log from the turn's start in `before`, only its files are read. Null unread.
  const startAt = async (here, before) => here && await (before?.start
    ? marksOf(here).then(marks => ({ ...before.start, uncommitted: marks })) : startOf(here)).catch(() => null);
  // A measured place worked in now has its files read beside Git's lookups (all of it without a log from
  // the turn's start); unread, the next call retries.
  const promoted = unique(named.filter(place => place !== null && placeIn(current?.places, place.worktree)?.measured));
  const measuring = Promise.all(promoted.map(async place => {
    const fresh = await startAt(await hereOf(place), placeIn(current.places, place.worktree));
    return fresh && { worktree: place.worktree, start: fresh };
  }));
  // Git gets a share of the time; where it does not answer, the session is where the nearest `.git` is.
  const lookup = place => place?.asked ? placeAt(place.worktree, seen, share).catch(() => place) : place;
  // A place the turn comes to is measured before the tool's change, where Git found it, once found.
  const arriving = Promise.all(coming.map(async place => {
    const real = await lookup(place);
    // Git that does not answer leaves the place without a start; Git that finds no branch there, no place.
    if (real === null) return { place, real: null, none: true };
    if (real === place && place.asked) return { place, real: null };
    // Git can find it in another worktree than its nearest `.git` names: that one is noted first, for visits.
    if (!samePlace(real.worktree, place.worktree)) await note(named, (entry, all) => !ofTurn(entry)
      || placeIn(entry.turn.places, real.worktree) ? entry : { ...entry, turn: { ...entry.turn, places: [...entry.turn.places,
        { ...keptOf(real), visited: hasGuest(all, sessionId, open, real.worktree), start: null, pending: true }] } });
    // One the turn only measured keeps its log from the turn's start.
    const prior = samePlace(real.worktree, place.worktree) ? undefined : placeIn(current.places, real.worktree);
    return { place, real: keptOf(real), start: await startAt(await hereOf(real), prior?.measured ? prior : undefined) };
  }));
  // The arrivals are awaited with the lookups: a failed note there is the call's error at once.
  const [found, arrivals] = await Promise.all([Promise.all(named.map(lookup)), arriving]);
  const places = unique(found.filter(place => place && !place.asked));
  const recentNow = places.reduceRight(rememberPlace, mine?.places ?? []);
  if (coming.length === 0 && promoted.length === 0 && sameOrder(recentNow, mine?.places)) return;
  const now = (await measuring).filter(Boolean);
  await note(found, (entry, all) => {
    const recent = places.reduceRight(rememberPlace, entry.places);
    if (!ofTurn(entry)) return { ...entry, places: recent, home: homeOf(entry, recent) };
    let turnPlaces = entry.turn.places.map(item => {
      const fresh = now.find(other => samePlace(other.worktree, item.worktree));
      return fresh === undefined || !item.measured ? item : { ...item, measured: false, start: fresh.start };
    });
    for (const { place, real, start, none } of arrivals) {
      const noted = placeIn(turnPlaces, place.worktree);
      // Another call can have measured it first, as here or above: its start stays.
      if (noted === undefined || noted.pending !== true) continue;
      if (none) turnPlaces = turnPlaces.filter(item => item !== noted);
      if (real === null) continue;
      // The start goes to the worktree Git found; one the turn only measured keeps its log from the turn's
      // start. A place still without a start is measured at the next call there.
      const other = samePlace(real.worktree, noted.worktree) ? undefined : placeIn(turnPlaces, real.worktree);
      const into = other === undefined ? noted : other.pending || other.measured && start?.uncommitted ? other : null;
      turnPlaces = turnPlaces.flatMap(item => item === noted && into !== noted ? [] : item !== into ? [item] : [{ ...real,
        visited: noted.visited || into.visited || hasGuest(all, sessionId, open, real.worktree),
        start: into.measured && into.start ? { ...into.start, uncommitted: start.uncommitted } : start, ...start === null && { pending: true } }]);
    }
    return { ...entry, places: recent, home: homeOf(entry, recent), turn: { ...entry.turn, places: turnPlaces } };
  });
}

export { noteTurnStart, noteToolCall };

const ofBranch = (one, other) => one.branch === other.branch && one.commonDir === other.commonDir;
const replacing = (records, newer) => keepLandings([...records.filter(item => !newer.some(other => ofBranch(other, item))), ...newer]);

/**
 * Decide the end of a turn: the text that holds it open, or null when it may end.
 *
 * `openSessions` are the other sessions still present, by id, with the directory
 * each one was opened in. `canHold` is false for a client that cannot continue a
 * turn; its commits still land.
 */
export async function landTurn({ root, clock, deadlineAt, sessionId, period, turnId = null, openSessions, canHold }) {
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
    // A turn that began since this end was first looked at is the next one: a hook can come without an id.
    began ??= mine?.turn?.at;
    if (!isTurn(mine?.turn, { period, turnId }) || mine.turn.at !== began) return null;
    const at = clock.now();
    let wrote = mine.wrote, text = null, request = null;
    const landings = [], lefts = [], heads = new Map();
    // Each place in the order the turn came to it, those it worked in before those it only measured;
    // the first one with something to ask holds the turn.
    for (const place of [...mine.turn.places.filter(item => !item.measured), ...mine.turn.places.filter(item => item.measured)]) {
      const said = (mine.turn.ready ?? []).some(item => samePlace(item.worktree, place.worktree));
      if ((!place.start && !said) || place.visited) continue;
      const here = await readWorktree(place.worktree, deadlineAt).catch(() => null);
      if (here === null || !samePlace(here.worktree, place.worktree)) continue;
      heads.set(place.worktree, here);
      const result = await decide({ place, here, state, mine: { ...mine, wrote }, sessionId, openOf, canHold,
        deadlineAt, at });
      if (result.text !== null) ({ text, request } = result);
      if (text !== null) break;
      wrote = result.wrote ?? wrote;
      if (result.landing) landings.push(result.landing);
      if (result.left) lefts.push(result.left);
    }
    // The checks leave time to record what the turn found.
    const pairs = text !== null ? [] : await checksOf(mine.turn.requests, heads, shareOf(deadlineAt));
    // Git was read outside the lock. If a peer landed or visited meanwhile, look again. A turn
    // allowed to end is over: a later end without a start of its own is not judged by it. The turn's
    // commits become the session's only when it may end.
    const change = known => text !== null
      ? { ...known, turn: { ...known.turn, requests: [...known.turn.requests, request] },
        ...request.nudged && { nudged: [...known.nudged ?? [], ...request.nudged].slice(-CHECKED_KEPT) } }
      : { ...known, at, wrote, turn: null, ended: endedOf(known), checked: [...known.checked, ...pairs].slice(-CHECKED_KEPT),
        landed: replacing(known.landed, landings),
        // A branch that landed is no longer one the session left unfinished.
        left: replacing(known.left, lefts).filter(item => !landings.some(landing => ofBranch(landing, item))) };
    if (await publish({ root, clock, deadlineAt, sessionId, landing: landings.length + lefts.length > 0, decidedOn: state, period,
      change }) !== null) return text;
    if (await readLandingPeriod(root) !== period) return null;
  }
  return null;
}
