import { lstat } from "node:fs/promises";

import { nearestCheckout, readLogEnd, readUncommitted, readWorktree } from "./landing-git.mjs";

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

/**
 * The place of each real directory in `dirs`, or null where there is none or it cannot be told. A
 * directory whose nearest `.git` is the top of a place in `known` is in that place without asking Git.
 */
export const placesOf = (dirs, known, seen, deadlineAt) => Promise.all(dirs.map(async dir => {
  if (typeof dir !== "string") return null;
  const checkout = await nearestCheckout(dir);
  if (checkout === null) return null;
  const match = placeIn(known, checkout);
  if (match !== undefined) return keptOf(match);
  // A place that cannot be told is no place: what the session does there is not judged.
  return placeAt(checkout, seen, deadlineAt).catch(() => null);
}));

/** Where a place stands now: the end of HEAD's log and the marks of uncommitted files. */
export const startOf = async here => ({ log: await readLogEnd(here), uncommitted: (await readUncommitted(here))?.marks ?? null });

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
  const { home, ...rest } = item;
  const places = Array.isArray(rest.places) ? rest.places
    : typeof home?.checkout === "string" && typeof home?.commonDir === "string"
      ? [{ worktree: home.checkout, commonDir: home.commonDir }] : [];
  const turn = rest.turn && typeof rest.turn === "object"
    ? { requests: [], ...rest.turn, places: Array.isArray(rest.turn.places) ? rest.turn.places : [] } : null;
  return { landed: [], wrote: [], ...rest, places, checked: Array.isArray(rest.checked) ? rest.checked : [], turn };
}

/** Whether a session works in `worktree` now: it was last seen there, or its last call named a write there. */
export const isIn = (item, worktree) => samePlace(item?.whereIn, worktree)
  || (item?.writing ?? []).some(place => samePlace(place, worktree));

// A path the text names goes to an agent as part of ACC's own words, so it may hold nothing else:
// letters, digits, spaces and the characters a path is made of. A place with any other name asks nothing.
const SHOWN = /^[A-Za-z0-9 ._/\\:-]+$/;
export const canShow = worktree => SHOWN.test(worktree);
