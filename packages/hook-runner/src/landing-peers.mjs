import { isSharedBranch, readBranchCommits, readUncommitted, readWorktree } from "./landing-git.mjs";
import { COMMITS_KEPT, samePlace } from "./landing-places.mjs";

// Which other sessions' branches overlap with this one, for a session that can have forgotten to say that its own
// is ready (docs/design/2026-12-29-landing-when-ready.md): nothing here asks an agent.

// The most peers' worktrees one end of a turn looks at, those seen last first.
const PEERS_READ = 8;

/** The other worktrees of this repository that a session of `ids` worked in. */
function placesOf({ here, state, ids }) {
  const found = [];
  for (const [, item] of Object.entries(state.sessions).filter(([id]) => ids(id))
    .sort(([, a], [, b]) => Date.parse(b.at) - Date.parse(a.at))) {
    for (const place of [...item.turn?.places ?? [], ...item.places ?? []]) {
      if (place.commonDir === here.commonDir && !samePlace(place.worktree, here.worktree)
        && !found.some(worktree => samePlace(worktree, place.worktree))) found.push(place.worktree);
    }
  }
  return found;
}

const branchAt = async (worktree, here, shared) => {
  // A worktree can be gone; that says nothing.
  const there = await readWorktree(worktree, here.deadlineAt).catch(() => null);
  return there?.branch && samePlace(there.worktree, worktree) && there.branch !== here.branch
    && !isSharedBranch(there.branch, shared) ? there : null;
};

/** The other sessions' branches, except `known`, that changed one of `files()`, committed or not. */
export async function overlapping({ here, shared, state, sessionId, open, since, known, files }) {
  const candidates = [];
  // Work that was over before this session began is ordinary Git history.
  const current = id => open.has(id) || Date.parse(state.sessions[id].at) >= Date.parse(since);
  for (const worktree of placesOf({ here, state, ids: id => id !== sessionId && current(id) })) {
    if (candidates.length === PEERS_READ) break;
    const there = await branchAt(worktree, here, shared);
    if (there !== null && !known.includes(there.branch)) candidates.push(there);
  }
  // This branch's own files are read only when there is something to compare them with.
  const mine = candidates.length === 0 ? null : new Set(await files());
  if (mine === null || mine.size === 0) return [];
  const shares = await Promise.all(candidates.map(async there => {
    // Without what the peer's branch took from the shared one or from this one.
    const own = await readBranchCommits(there, { shared, peers: [here.head], limit: COMMITS_KEPT });
    const theirs = [...own?.files ?? [],
      ...Object.keys((await readUncommitted(there))?.marks ?? {})];
    return theirs.some(file => mine.has(file));
  }));
  return candidates.filter((_, index) => shares[index]).map(there => there.branch);
}
