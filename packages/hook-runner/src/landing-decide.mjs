import { changedBetween, changedSince, contains, countMissing, filesMissingFrom, hasBase, isPushed, isPushedHead,
  isSharedBranch, offersWork, readOwnCommits, readShared, readUncommitted, readWorktree, readWritten,
  showsWithoutFetching } from "./landing-git.mjs";
import { mergesCleanly } from "./landing-merge.mjs";
import { canShow, isIn, samePlace } from "./landing-places.mjs";
import { commitText, trialText } from "./landing-text.mjs";

// What the end of a turn asks for in one of its places (landing.mjs).
//
// Only finished work is compared (docs/design/2026-12-29-landing-when-ready.md): a branch that is pushed, or
// that its session said is ready in this turn (`acc landing ready`). An end asks for nothing before that, and
// a peer's commit counts only once its branch is finished too.

// A request is made once a turn: a session that ends again without doing it decided so. Each
// worktree of a turn gets this many, so one place never uses up another's.
const REQUESTS_PER_PLACE = 4;
// As many as fit in one command line on Windows; a session's oldest ones leave first.
const COMMITS_KEPT = 500;
const someOf = async (items, test) => { for (const item of items) if (await test(item)) return true; return false; };

const withWritten = (wrote, written) => written.length === 0 ? wrote
  : [...new Set([...wrote, ...written])].slice(-COMMITS_KEPT);

/**
 * Whether a trial merge between this branch and the landed `item` was made already, by either side. A
 * pair checked one commit of each side. It still holds for the commits both sides added since while those
 * leave the files the other side changed alone, or while Git merges the two without a conflict.
 */
async function alreadyTried(here, item, { mine, theirs, changed }) {
  const theirFiles = new Set(item.files);
  const apart = async (from, to, files) => {
    if (from === to) return true;
    const since = await changedBetween(here, from, to);
    return since !== null && !since.some(file => files.has(file));
  };
  const pairs = [...mine.map(pair => ({ ours: pair.head, peer: pair.commit, commonDir: pair.commonDir })),
    ...theirs.map(pair => ({ ours: pair.commit, peer: pair.head, commonDir: pair.commonDir }))];
  const has = async (from, to) => from === to || await contains(here, from, to);
  let tried = false;
  for (const pair of pairs) {
    if (pair.commonDir !== here.commonDir || !await has(pair.ours, here.head) || !await has(pair.peer, item.commit)) continue;
    if (await apart(pair.ours, here.head, theirFiles) && await apart(pair.peer, item.commit, changed)) return true;
    tried = true;
  }
  return tried && await mergesCleanly(here, here.head, item.commit) === true;
}

/** The landed commit to try a merge with first, with how many files both sides changed; null when none is due. */
async function mergeDue({ here, shared, own, uncommitted, state, mine, sessionId, open, offered }) {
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
    if (item.ready !== true && !await isPushed(here, item.commit)) continue;
    if (await alreadyTried(here, item, { mine: mine.checked ?? [], theirs: item.checked, changed })) continue;
    // An older Git cannot show a merge without fetching, so none is asked for there.
    if (!(shows ??= await showsWithoutFetching(here))) return null;
    // Without a common ancestor, Git merges nothing.
    if (!await offersWork(here, item) || !await hasBase(here, item.commit)) continue;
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
  // A detached HEAD has no branch to commit on or to offer.
  if (here.branch === null) return NOTHING;
  const written = await readWritten(here, place.start.log);
  const wrote = withWritten(mine.wrote, written);
  const landed = mine.landed.some(item => item.commit === here.head);
  const declared = (turn.ready ?? []).some(item => samePlace(item.worktree, here.worktree) && item.branch === here.branch);
  // A push can come turns after the commits it brings, and by the user's hand between two turns: the first
  // end that finds this head pushed judges it.
  const pushed = (declared || !landed) && wrote.length > 0 && await isPushedHead(here, here.head);
  const finished = declared || pushed;
  // A place the turn only measured has nothing new without a commit written there or a finished branch: what is
  // uncommitted there can be anybody's, so it is never asked for.
  if (place.measured && written.length === 0 && !finished) return NOTHING;
  // Unfinished work is neither asked about nor offered to a peer.
  if (!finished) {
    // Two sessions in one worktree: these commits can be the other's.
    const shares = written.length > 0
      && (await readPeers({ here, state, open: await openOf(), deadlineAt })).inside;
    return shares ? NOTHING : { ...NOTHING, wrote };
  }
  const shared = await readShared(here);
  const own = await readOwnCommits(here, { wrote, shared });
  const holds = canHold && !isSharedBranch(here.branch, shared) && canShow(here.worktree);
  // What is uncommitted beside a pushed branch is the next work; beside a declared one it was left behind.
  const dirty = holds && declared ? await readUncommitted(here) : null;
  const fresh = place.start.uncommitted !== null && !place.measured
    ? changedSince(place.start.uncommitted, dirty?.marks ?? null) : [];
  if (own.commits.length === 0 && fresh.length === 0) return { ...NOTHING, wrote };
  const open = await openOf();
  const peers = await readPeers({ here, state, open, deadlineAt });
  // Two sessions in one worktree: neither one's work can be told from the other's.
  if (peers.inside) return NOTHING;

  const asked = turn.requests.filter(hold => samePlace(hold.worktree, here.worktree));
  if (holds && asked.length < REQUESTS_PER_PLACE) {
    // What is still uncommitted after the commit ACC asked for was left out on purpose.
    const commit = fresh.length > 0 && !asked.some(hold => hold.commit);
    const offered = asked.flatMap(hold => hold.merge ?? []);
    // The trial runs in a worktree of its own: nothing left in this one keeps it out.
    const due = await mergeDue({ here, shared, state, mine, sessionId, open, own, uncommitted: commit ? fresh : [], offered });
    if (due !== null || (commit && peers.elsewhere)) {
      // The turn's commits become the session's only when the turn is allowed to end.
      return { text: due !== null ? trialText({ ...due, worktree: here.worktree, pushed }, commit) : commitText(here.worktree),
        request: { worktree: here.worktree, commonDir: here.commonDir, commit, merge: due?.commit } };
    }
  }
  const lands = own.commits.length > 0 && !landed;
  return { text: null, wrote,
    landing: lands ? { commit: here.head, at, ...own, worktree: here.worktree, branch: here.branch,
      commonDir: here.commonDir, ...declared && { ready: true } } : null };
}

/**
 * The pairs a turn's trial merges checked: each peer commit asked about, with the head of the branch
 * asked, where the two now merge without a conflict. A trial the session declined leaves them as they
 * were, and then nothing is recorded.
 */
export async function checksOf(requests, places, deadlineAt) {
  const pairs = [];
  // A request of the first version names no worktree.
  for (const { worktree, merge } of requests) {
    if (typeof merge !== "string" || typeof worktree !== "string") continue;
    const here = places.get(worktree) ?? await readWorktree(worktree, deadlineAt).catch(() => null);
    if (here !== null && await mergesCleanly({ ...here, deadlineAt }, here.head, merge)) {
      pairs.push({ commit: merge, head: here.head, commonDir: here.commonDir });
    }
  }
  return pairs;
}
