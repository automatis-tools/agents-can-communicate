import { changedBetween, changedSince, contains, countMissing, filesMissingFrom, isSharedBranch, mergeCanStart,
  offersWork, readOwnCommits, readShared, readUncommitted, readWorktree, readWritten,
  showsWithoutFetching } from "./landing-git.mjs";
import { canShow, isIn, samePlace } from "./landing-places.mjs";
import { commitText, trialText } from "./landing-text.mjs";

// What the end of a turn asks for in one of its places (landing.mjs).

// A request is made once a turn: a session that ends again without doing it decided so. All
// requests of one turn together end here, whatever places they were made in.
export const REQUESTS_PER_TURN = 4;
// As many as fit in one command line on Windows; a session's oldest ones leave first.
const COMMITS_KEPT = 500;
const someOf = async (items, test) => { for (const item of items) if (await test(item)) return true; return false; };

export const withWritten = (wrote, written) => written.length === 0 ? wrote
  : [...new Set([...wrote, ...written])].slice(-COMMITS_KEPT);

/**
 * Whether a trial merge between this branch and the landed `item` was made already, by either side. A
 * pair checked one commit of each side; it still holds while this branch's commits since leave the files
 * the peer changed alone, and the peer's commits since leave the files this side changed alone.
 */
async function alreadyTried(here, item, { mine, theirs, changed }) {
  const theirFiles = new Set(item.files);
  const holds = async (from, to, files) => {
    if (from === to) return true;
    if (!await contains(here, from, to)) return false;
    const since = await changedBetween(here, from, to);
    return since !== null && !since.some(file => files.has(file));
  };
  const pairs = [...mine.map(pair => ({ ours: pair.head, peer: pair.commit, commonDir: pair.commonDir })),
    ...theirs.map(pair => ({ ours: pair.commit, peer: pair.head, commonDir: pair.commonDir }))];
  for (const pair of pairs) {
    if (pair.commonDir === here.commonDir && await holds(pair.ours, here.head, theirFiles)
      && await holds(pair.peer, item.commit, changed)) return true;
  }
  return false;
}

/** The landed commit to try a merge with first, with how many files both sides changed; null when none is due. */
async function mergeDue({ here, shared, own, uncommitted, kept, state, mine, sessionId, open, offered }) {
  const changed = new Set([...own.files, ...uncommitted]);
  const landed = Object.entries(state.sessions).filter(([id]) => id !== sessionId)
    .flatMap(([id, item]) => (item.landed ?? []).map(landing => ({ id, ...landing, checked: item.checked ?? [] })))
    .filter(item => item.commonDir === here.commonDir && !samePlace(item.worktree, here.worktree)
      && item.branch !== here.branch
      // Work that was over before this session began is ordinary Git history.
      && (open.has(item.id) || Date.parse(item.at) >= Date.parse(mine.since)))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  let shows;
  for (const item of landed) {
    // The recorded names answer for most landings without asking Git. A trial the session was asked
    // for this turn and declined leaves the next one to offer, unless that one brings the declined
    // commit along under another id.
    if (!item.files.some(file => changed.has(file)) || offered.includes(item.commit)
      || await someOf(offered, async commit => await contains(here, commit, item.commit) && !await contains(here, commit, here.head))) continue;
    if (await alreadyTried(here, item, { mine: mine.checked ?? [], theirs: item.checked, changed })) continue;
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

/**
 * Where the other open sessions are. `inside`: one works in this very worktree now. `elsewhere`: one
 * works in another worktree of this repository, now or in its recent turns. A session known to work
 * only in other repositories, or nowhere yet, counts in neither.
 */
async function readPeers({ here, state, open, deadlineAt }) {
  let inside = false, elsewhere = false;
  const look = place => {
    if (place?.commonDir !== here.commonDir) return;
    if (samePlace(place.worktree, here.worktree)) inside = true; else elsewhere = true;
  };
  await Promise.all([...open].map(async ([id, root]) => {
    const item = state.sessions[id];
    if (item === undefined) {
      // A session that noted nothing yet is where it was opened.
      if (typeof root !== "string") return;
      return readWorktree(root, deadlineAt).then(place => place?.branch ? look(place) : undefined, error => {
        // A peer's directory can be gone; that says nothing about this one.
        if (Date.now() >= deadlineAt) throw error;
      });
    }
    if (isIn(item, here.worktree)) inside = true;
    for (const place of [...item.places ?? [], ...item.turn?.places ?? []]) {
      if (place.commonDir === here.commonDir && !samePlace(place.worktree, here.worktree)) elsewhere = true;
    }
  }));
  return { inside, elsewhere };
}

const NOTHING = { text: null, wrote: null, landing: null };

/**
 * What the end of a turn asks for in one place, if anything, and what it lands there. `requests` are the
 * turn's requests so far, in every place.
 */
export async function decide({ place, here, state, mine, sessionId, openOf, canHold, deadlineAt, at }) {
  const { turn } = mine;
  // A detached HEAD has no branch to commit on or to offer. After a visit, a change here can be the guest's.
  if (here.branch === null || place.visited) return NOTHING;
  const written = await readWritten(here, place.start.log);
  // A place the turn only measured has nothing new without a commit written there: what is uncommitted
  // there can be anybody's, so it is never asked for.
  if (place.measured && written.length === 0) return NOTHING;
  const shared = await readShared(here);
  const wrote = withWritten(mine.wrote, written);
  const own = await readOwnCommits(here, { wrote, shared });
  const holds = canHold && !isSharedBranch(here.branch, shared) && canShow(here.worktree);
  const dirty = holds ? await readUncommitted(here) : null;
  const fresh = place.start.uncommitted !== null && !place.measured
    ? changedSince(place.start.uncommitted, dirty?.marks ?? null) : [];
  if (own.commits.length === 0 && fresh.length === 0) return { ...NOTHING, wrote };
  const open = await openOf();
  const peers = await readPeers({ here, state, open, deadlineAt });
  // Two sessions in one worktree: neither one's work can be told from the other's.
  if (peers.inside) return NOTHING;

  const asked = turn.requests.filter(hold => samePlace(hold.worktree, here.worktree));
  if (holds && (fresh.length > 0 || written.length > 0) && turn.requests.length < REQUESTS_PER_TURN) {
    // What is still uncommitted after the commit ACC asked for was left out on purpose.
    const commit = fresh.length > 0 && !asked.some(hold => hold.commit);
    const offered = asked.flatMap(hold => hold.merge ?? []);
    // Files the session is not asked to commit stay as they are.
    const kept = dirty === null ? null : new Set(Object.keys(dirty.marks).filter(file => !(commit && fresh.includes(file))));
    // Git starts no merge while anything stays staged.
    const due = kept === null || dirty.staged.some(file => kept.has(file)) ? null
      : await mergeDue({ here, shared, state, mine, sessionId, open, own, uncommitted: commit ? fresh : [], kept, offered });
    if (due !== null || (commit && peers.elsewhere)) {
      // The turn's commits become the session's only when the turn is allowed to end.
      return { text: due !== null ? trialText({ ...due, worktree: here.worktree }, commit) : commitText(here.worktree),
        request: { worktree: here.worktree, commonDir: here.commonDir, commit, merge: due?.commit } };
    }
  }
  const lands = own.commits.length > 0 && !mine.landed.some(item => item.commit === here.head);
  return { text: null, wrote, head: here.head,
    landing: lands ? { commit: here.head, at, ...own, worktree: here.worktree, branch: here.branch,
      commonDir: here.commonDir } : null };
}
