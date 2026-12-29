import { lstat } from "node:fs/promises";

import path from "node:path";

import { readLogEnd, readUncommitted, readWorktree } from "./landing-git.mjs";

// Where a session works (docs/design/2026-12-20-landing-parent-folders.md): its places are the
// worktrees it works in, wherever it was opened. A place is a worktree as Git finds it, with a branch:
// `{ worktree, commonDir }`. Two places are one when their worktrees are.

// The places a session keeps from its earlier turns, newest first.
const RECENT_PLACES = 8;
// The landings a session keeps: one a branch, so many a repository and in all, oldest leaving first.
const BRANCHES_A_REPOSITORY = 8;
const LANDINGS_KEPT = 64;
// The trial merges a session keeps a note of, oldest leaving first.
export const CHECKED_KEPT = 64;
// The most of a session's commits, or of a branch's, that are kept and looked at.
export const COMMITS_KEPT = 500;

// Windows names a place in any letter case.
const fold = value => process.platform === "win32" ? value.toLowerCase() : value;
export const samePlace = (one, other) => typeof one === "string" && typeof other === "string" && fold(one) === fold(other);
export const placeIn = (places, worktree) => (places ?? []).find(place => samePlace(place?.worktree, worktree));

/**
 * The place of the worktree whose top Git finds from `checkout`, a directory with a `.git` entry. `seen`
 * keeps one answer for each such directory, so one hook asks Git once for each. Null outside Git, before
 * a first commit, and with a detached HEAD, such as a trial merge's temporary worktree. `here` is Git
 * in that worktree; it is never kept.
 */
export function placeAt(checkout, seen, deadlineAt) {
  return seen[checkout] ??= readWorktree(checkout, deadlineAt).then(here => here === null || here.branch === null
    ? null : { worktree: here.worktree, commonDir: here.commonDir, here });
}

/** Where a place stands now: the end of HEAD's log and the marks of uncommitted files. */
export const startOf = async (here, { files = true } = {}) => ({ log: await readLogEnd(here),
  uncommitted: files ? await marksOf(here) : null });

// The turn of a session that works in one of `visits` is visited there. A turn of the first version,
// which has `away` from its first note on, is visited as a whole at its home, or anywhere before it has one.
const isVisit = (visits, worktree) => visits.some(dir => samePlace(dir, worktree));
export function visitedIn(item, visits) {
  if (!item?.turn) return item;
  const old = item.turn.away !== undefined && visits.length > 0
    && (item.home?.checkout === undefined || isVisit(visits, item.home.checkout));
  if (!old && !item.turn.places.some(place => isVisit(visits, place.worktree))) return item;
  return { ...item, turn: { ...item.turn, ...old ? { visited: true } : {},
    places: item.turn.places.map(place => isVisit(visits, place.worktree) ? { ...place, visited: true } : place) } };
}

/** The marks of a place's uncommitted files now; null when Git cannot say. */
export const marksOf = async here => (await readUncommitted(here))?.marks ?? null;

/** Whether a place's worktree is gone, so the session forgets it. */
export const isGone = place => lstat(place.worktree).then(() => false, error => error.code === "ENOENT");

/** What is kept of a place: never Git. */
export const keptOf = ({ worktree, commonDir }) => ({ worktree, commonDir });

/** The session's places with `place` first, each once. */
export const rememberPlace = (places, place) => [keptOf(place), ...(places ?? [])
  .filter(item => !samePlace(item.worktree, place.worktree))].slice(0, RECENT_PLACES);

/** One landing a branch: up to eight branches in each repository and 64 in all, the newest kept. */
export function keepLandings(landed) {
  const kept = [], counts = new Map();
  for (const item of [...landed].reverse()) {
    const count = counts.get(item.commonDir) ?? 0;
    if (count >= BRANCHES_A_REPOSITORY || kept.length >= LANDINGS_KEPT) continue;
    counts.set(item.commonDir, count + 1);
    kept.push(item);
  }
  return kept.reverse();
}

/**
 * A session entry as this version keeps it. The first version's home becomes the session's one place;
 * its running turn, noted without places, is not judged.
 */
export function entryOf(item) {
  if (item === null || typeof item !== "object") return item;
  // The first version's `home` stays as it was: a session that still runs it reads its own entry.
  const { home } = item;
  const places = Array.isArray(item.places) ? item.places
    : typeof home?.checkout === "string" && typeof home?.commonDir === "string"
      ? [{ worktree: home.checkout, commonDir: home.commonDir }] : [];
  const turn = item.turn && typeof item.turn === "object"
    ? { requests: [], ...item.turn, places: Array.isArray(item.turn.places) ? item.turn.places : [] } : null;
  return { landed: [], left: [], wrote: [], ...item, places, checked: Array.isArray(item.checked) ? item.checked : [], turn };
}

/** The first version's home, for its readers: a session's first place. */
export const homeOf = (entry, places) => entry?.home ?? (places.length === 0 ? undefined
  : { checkout: places[0].worktree, commonDir: places[0].commonDir });

/** Whether a session works in `worktree` now: it was last seen there, or its last call named a write there. */
export const isIn = (item, worktree) => item != null && !("whereIn" in item)
  // A session of the first version names directories: it is in each worktree that holds one of them.
  ? [item.where, ...item.writing ?? []].some(dir => holds(worktree, dir))
  : samePlace(item?.whereIn, worktree) || (item?.writing ?? []).some(place => samePlace(place, worktree));

// Whether `dir` is `worktree` or under it.
function holds(worktree, dir) {
  if (typeof dir !== "string") return false;
  for (let at = dir; ; at = path.dirname(at)) {
    if (samePlace(at, worktree)) return true;
    if (at === path.dirname(at)) return false;
  }
}

// A path the text names goes to an agent as part of ACC's own words, so it may hold nothing else: a
// short absolute path whose names are made of letters, digits, `.`, `_` and `-`, which no sentence is. A
// place with any other path asks nothing.
const SHOWN = { posix: /^\/[A-Za-z0-9._/-]+$/, win32: /^[A-Za-z]:\\[A-Za-z0-9._\\-]+$/ };
export const canShow = (worktree, platform = process.platform) => typeof worktree === "string"
  && worktree.length <= 240 && SHOWN[platform === "win32" ? "win32" : "posix"].test(worktree);

// Git that measures places the turn only may come to gets this share of what is left of the deadline:
// the rest stays for publishing what it found.
const MEASURE_SHARE = 0.6;
// Whole milliseconds: a process's time limit is one.
export const shareOf = deadlineAt => Date.now() + Math.floor(Math.max(0, deadlineAt - Date.now()) * MEASURE_SHARE);

/** Where each place of `places` stands now, as `{ place, real, start, gone }`; Git is asked until `deadlineAt`. */
export const measure = (places, seen, deadlineAt, { files = true } = {}) => Promise.all(places.map(async place => {
  const real = await placeAt(place.worktree, seen, deadlineAt).catch(() => null);
  // A worktree that Git finds around the noted one was looked at in less: it is not judged in this turn.
  if (real === null || !samePlace(real.worktree, place.worktree)) {
    return { place, real: real && keptOf(real), start: null, gone: real === null && await isGone(place) };
  }
  return { place, real: keptOf(real), start: await startOf(real.here, { files }).catch(() => null) };
}));

export const unique = places => places.reduce((all, place) => placeIn(all, place.worktree) === undefined ? [...all, place] : all, []);
export const sameOrder = (one, other = []) => one.length === other.length
  && one.every((place, index) => samePlace(place.worktree, other[index].worktree));
