import { changedBetween, isSharedBranch, mergeBase, readOwnCommits, readUncommitted, readWorktree } from "./landing-git.mjs";
import { samePlace } from "./landing-places.mjs";

// What landing finds out about other sessions' branches where Git shows no push
// (docs/design/2026-12-29-landing-when-ready.md): nothing here asks an agent.

// The most peers' worktrees one end of a turn looks at, those seen last first.
const PEERS_READ = 8;

/** The other worktrees of this repository that a session of `ids` worked in, with its entry. */
function placesOf({ here, state, ids }) {
  const found = [];
  for (const [id, item] of Object.entries(state.sessions).filter(([id]) => ids(id))
    .sort(([, a], [, b]) => Date.parse(b.at) - Date.parse(a.at))) {
    for (const place of [...item.turn?.places ?? [], ...item.places ?? []]) {
      if (place.commonDir === here.commonDir && !samePlace(place.worktree, here.worktree)
        && !found.some(known => known.id === id && samePlace(known.worktree, place.worktree))) {
        found.push({ id, item, worktree: place.worktree });
      }
    }
  }
  return found;
}

// Work that was over before this session began is ordinary Git history.
const isCurrent = ({ state, open, since }) => id => open.has(id) || Date.parse(state.sessions[id].at) >= Date.parse(since);

const branchAt = async (worktree, here, shared) => {
  // A worktree can be gone; that says nothing.
  const there = await readWorktree(worktree, here.deadlineAt).catch(() => null);
  return there?.branch && samePlace(there.worktree, worktree) && there.branch !== here.branch
    && !isSharedBranch(there.branch, shared) ? there : null;
};

/**
 * The branches of sessions that ended since this one began, as finished work: nobody is left to say it. One
 * that an open session works in now is that session's.
 */
export async function endedWork({ here, shared, state, sessionId, open, since }) {
  const taken = placesOf({ here, state, ids: id => id !== sessionId && open.has(id) });
  const current = isCurrent({ state, open, since });
  const ended = placesOf({ here, state, ids: id => id !== sessionId && !open.has(id) && current(id) })
    .filter(({ worktree }) => !taken.some(other => samePlace(other.worktree, worktree))).slice(0, PEERS_READ);
  return (await Promise.all(ended.map(async ({ id, item, worktree }) => {
    const there = await branchAt(worktree, here, shared);
    if (there === null) return [];
    const own = await readOwnCommits(there, { wrote: item.wrote ?? [], shared });
    return own.commits.length === 0 ? [] : [{ id, commit: there.head, at: item.at, ...own, worktree, branch: there.branch,
      commonDir: here.commonDir, checked: item.checked ?? [], ready: true }];
  }))).flat();
}

/** The other sessions' branches, except `known`, that changed one of `files()`, committed or not. */
export async function overlapping({ here, shared, state, sessionId, open, since, known, files }) {
  const candidates = [], current = isCurrent({ state, open, since });
  for (const { worktree } of placesOf({ here, state, ids: id => id !== sessionId && current(id) })) {
    if (candidates.length === PEERS_READ) break;
    if (candidates.some(there => samePlace(there.worktree, worktree))) continue;
    const there = await branchAt(worktree, here, shared);
    if (there !== null && !known.includes(there.branch)) candidates.push(there);
  }
  // This branch's own files are read only when there is something to compare them with.
  const mine = candidates.length === 0 ? null : new Set(await files());
  if (mine === null || mine.size === 0) return [];
  const shares = await Promise.all(candidates.map(async there => {
    const base = await mergeBase(here, there.head);
    if (base === null) return false;
    const theirs = [...await changedBetween(here, base, there.head) ?? [],
      ...Object.keys((await readUncommitted(there))?.marks ?? {})];
    return theirs.some(file => mine.has(file));
  }));
  return candidates.filter((_, index) => shares[index]).map(there => there.branch);
}
