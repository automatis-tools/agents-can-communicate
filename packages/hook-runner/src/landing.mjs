import { readFile, realpath } from "node:fs/promises";
import path from "node:path";

import { landingDir, readLandingPeriod, withLandingWriter, writeLandingFile } from "@agents-can-communicate/cli/hook-support";

import { decide } from "./landing-decide.mjs";
import { nearestCheckout, readWorktree } from "./landing-git.mjs";
import { CHECKED_KEPT, entryOf, isGone, isIn, keepLandings, keptOf, placeAt, placeIn, placesOf, rememberPlace,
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

const stateFile = root => path.join(landingDir(root), "state.json");

async function readState(root) {
  let value;
  try { value = JSON.parse(await readFile(stateFile(root), "utf8")); }
  catch (error) { if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error; }
  const sessions = value?.sessions !== null && typeof value?.sessions === "object" ? value.sessions : {};
  return { landings: Number.isSafeInteger(value?.landings) ? value.landings : 0,
    sessions: Object.fromEntries(Object.entries(sessions).map(([id, item]) => [id, entryOf(item)])) };
}

// The turn of a session that works in one of `visits` is visited there.
const visited = (item, visits) => !item?.turn?.places.some(place => visits.some(dir => samePlace(dir, place.worktree)))
  ? item : { ...item, turn: { ...item.turn, places: item.turn.places.map(place =>
    visits.some(dir => samePlace(dir, place.worktree)) ? { ...place, visited: true } : place) } };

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
      .map(([id, item]) => [id, visited(item, visits)]);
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

// Whether another open session works in `worktree`: a change there can be its.
const hasGuest = (all, sessionId, open, worktree) => Object.entries(all)
  .some(([id, item]) => id !== sessionId && open.has(id) && isIn(item, worktree));

/**
 * Note where a turn starts, so its end can tell this session's work from what the user, a peer or an
 * earlier turn had left in its places. Its places are the worktree it starts in and the session's recent
 * places: a turn that only commits from the shell is still measured there. The turn is noted before Git
 * is read, with the start worktree as its nearest `.git` names it: an end that comes before the note of
 * Git is finished asks for nothing. A message that joins the running turn starts none.
 */
async function noteTurnStart({ turnId = null, ...note }) {
  const { root, clock, deadlineAt, sessionId, cwd, period, openSessions } = note;
  const { sessions } = await readState(root);
  const mine = sessions[sessionId];
  if (turnId !== null && mine?.turn?.id === turnId && mine.turn.period === period) return noteToolCall(note);
  const dir = await realpath(cwd).catch(() => null);
  const checkout = dir === null ? null : await nearestCheckout(dir);
  const recent = mine?.places ?? [];
  const known = placeIn(recent, checkout);
  // Until Git said where it is, the start directory is in the worktree its nearest `.git` names.
  const first = checkout === null ? null : known ?? { worktree: checkout, commonDir: null };
  const noted = [...first ? [first] : [], ...recent.filter(place => place !== known)].map(keptOf);
  const open = new Set((await openSessions()).map(item => item.sessionId));
  const at = clock.now();
  // Another open session that works in a place makes it visited, also when it comes later. Only the
  // start worktree is where this session works now: the turn of a peer there is visited.
  await publish({ root, clock, deadlineAt, sessionId, visits: first === null ? [] : [first.worktree],
    change: (entry, all) => ({ landed: [], wrote: [], since: at, places: [], checked: [], ...entry, at, where: dir,
      whereIn: first?.worktree ?? null,
      // A new turn ends the client's turn before it, also one interrupted without an end: its calls are
      // over. Without both ids, nothing tells which turn a write was named in, and it stays.
      writing: turnId !== null && entry?.writingIn != null && entry.writingIn !== turnId ? [] : entry?.writing ?? [],
      turn: { id: turnId, period, at, requests: [], places: noted.map(place =>
        ({ ...place, visited: hasGuest(all, sessionId, open, place.worktree) })) } }) });
  const seen = {};
  const found = await Promise.all(noted.map(async place => {
    const real = await placeAt(place.worktree, seen, deadlineAt).catch(() => null);
    // A worktree that Git finds around the noted one was looked at in less: it is not judged in this turn.
    if (real === null || !samePlace(real.worktree, place.worktree)) {
      return { place, real: real && keptOf(real), start: null, gone: real === null && await isGone(place) };
    }
    return { place, real: keptOf(real), start: await startOf(real.here).catch(() => null) };
  }));
  // Where Git found the start worktree to be another than its nearest `.git` names, this session works
  // there: the turn of a peer there is visited.
  const moved = first === null || found[0].real === null || samePlace(found[0].real.worktree, first.worktree)
    ? [] : [found[0].real.worktree];
  await publish({ root, clock, deadlineAt, sessionId, visits: moved, change: entry => {
    if (entry?.turn?.at !== at) return entry;
    let places = [];
    for (const { place, real, start } of found) {
      const noting = entry.turn.places.find(item => samePlace(item.worktree, place.worktree));
      if (real === null || placeIn(places, real.worktree) !== undefined) continue;
      places = [...places, { ...real, visited: Boolean(noting?.visited), start }];
    }
    const lost = found.filter(item => item.gone).map(item => item.place.worktree);
    const kept = entry.places.filter(place => !lost.some(worktree => samePlace(worktree, place.worktree)));
    const confirmed = first === null ? null : found[0].real;
    // Where Git did not answer, the session is still known to be where its nearest `.git` is.
    return { ...entry, whereIn: confirmed?.worktree ?? first?.worktree ?? null,
      places: confirmed === null ? kept : rememberPlace(kept, confirmed), turn: { ...entry.turn, places } };
  } });
}

/**
 * Before a tool call, note where it works: the place of its directory and of each file it names to
 * write, where the client tells them. A place the turn has not been to gets its start now, before the
 * tool runs. In a place where another open session works, the turn is visited; and every other turn
 * that has one of these places is visited there. A directory in no place leaves the turn as it was.
 * The places it writes stay noted until its next call: a turn that comes there while the write may
 * still come is visited too.
 */
async function noteToolCall({ root, clock, deadlineAt, sessionId, cwd, targets = [], turnId = null, openSessions }) {
  const { sessions } = await readState(root);
  const dir = await realpath(cwd).catch(() => null);
  const writes = await Promise.all(targets.map(target => dir === null ? null : realDir(dir, target)));
  const mine = sessions[sessionId];
  const current = mine?.turn ?? null;
  // Seen here already, writing nowhere: nothing new to note.
  if (mine !== undefined && mine.where === dir && writes.length === 0 && !mine.writing?.length
    && (current === null || mine.whereIn === null || placeIn(current.places, mine.whereIn) !== undefined)) return;
  const seen = {};
  const [here, ...wrote] = await placesOf([dir, ...writes], [...current?.places ?? [], ...mine?.places ?? []], seen, deadlineAt);
  const places = [here, ...wrote].filter(Boolean).reduce((all, place) =>
    placeIn(all, place.worktree) === undefined ? [...all, place] : all, []);
  const fresh = current === null ? [] : places.filter(place => placeIn(current.places, place.worktree) === undefined);
  // A place the turn comes to now is measured from before the tool's change.
  const starts = await Promise.all(fresh.map(async place => {
    const real = place.here ?? (await placeAt(place.worktree, seen, deadlineAt).catch(() => null))?.here;
    return real === undefined ? null : startOf(real).catch(() => null);
  }));
  const open = fresh.length === 0 ? new Set() : new Set((await openSessions?.() ?? []).map(item => item.sessionId));
  const at = clock.now();
  await publish({ root, clock, deadlineAt, sessionId, visits: places.map(place => place.worktree),
    change: (entry, all) => {
      const known = entry ?? { landed: [], wrote: [], since: at, places: [], checked: [], turn: null };
      const turn = known.turn === null || known.turn.at !== current?.at ? known.turn : { ...known.turn,
        places: [...known.turn.places, ...fresh.filter(place => placeIn(known.turn.places, place.worktree) === undefined)
          .map(place => ({ ...keptOf(place), visited: hasGuest(all, sessionId, open, place.worktree),
            start: starts[fresh.indexOf(place)] }))] };
      return { ...known, at, where: dir, whereIn: here?.worktree ?? null,
        writing: wrote.filter(Boolean).map(place => place.worktree),
        // A call without an id belongs to no turn that is known: the start of its own can have been missed.
        writingIn: turnId, places: places.reduceRight(rememberPlace, known.places), turn };
    } });
}

export { noteTurnStart, noteToolCall };

/** The pairs a turn's trial merges checked: each peer commit asked about, with the head of the branch asked. */
async function checksOf(requests, heads, deadlineAt) {
  const pairs = [];
  for (const { worktree, commonDir, merge } of requests) {
    if (typeof merge !== "string") continue;
    const head = heads.get(worktree) ?? (await readWorktree(worktree, deadlineAt).catch(() => null))?.head;
    if (typeof head === "string") pairs.push({ commit: merge, head, commonDir });
  }
  return pairs;
}

// A landing whose commit is the head a pair checked keeps the peer commit it was made to merge with.
const withChecks = (landed, pairs) => landed.map(item => {
  const commits = pairs.filter(pair => pair.head === item.commit && pair.commonDir === item.commonDir).map(pair => pair.commit);
  return commits.length === 0 ? item : { ...item, checked: [...new Set([...item.checked ?? [], ...commits])] };
});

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
    const landings = [], heads = new Map();
    // Each place in the order the turn came to it; the first one with something to ask holds the turn.
    for (const place of mine.turn.places) {
      if (!place.start || place.visited) continue;
      const here = await readWorktree(place.worktree, deadlineAt).catch(() => null);
      if (here === null || !samePlace(here.worktree, place.worktree)) continue;
      heads.set(place.worktree, here.head);
      const result = await decide({ place, here, state, mine: { ...mine, wrote }, sessionId, openOf, canHold,
        deadlineAt, at });
      if (result.text !== null) ({ text, request } = result);
      if (text !== null) break;
      wrote = result.wrote ?? wrote;
      if (result.landing) landings.push(result.landing);
    }
    const pairs = text !== null ? [] : await checksOf(mine.turn.requests, heads, deadlineAt);
    // Git was read outside the lock. If a peer landed or visited meanwhile, look again. A turn
    // allowed to end is over: a later end without a start of its own is not judged by it. The turn's
    // commits become the session's only when it may end.
    const change = known => text !== null
      ? { ...known, turn: { ...known.turn, requests: [...known.turn.requests, request] } }
      : { ...known, wrote, turn: null, checked: [...known.checked, ...pairs].slice(-CHECKED_KEPT),
        landed: withChecks(keepLandings([...known.landed.filter(item => !landings.some(landing =>
          landing.branch === item.branch && landing.commonDir === item.commonDir)), ...landings]), pairs) };
    if (await publish({ root, clock, deadlineAt, sessionId, landing: landings.length > 0, decidedOn: state, period,
      change }) !== null) return text;
    if (await readLandingPeriod(root) !== period) return null;
  }
  return null;
}
