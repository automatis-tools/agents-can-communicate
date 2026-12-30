import { changedBetween, changedSince, COMMITS_KEPT, contains, countMissing, filesMissingFrom, filesOf, hasBase, isPushedHead,
  isSharedBranch, offersWork, pushedPart, readBranchCommits, readNames, readOwnCommits, readShared, readUncommitted, readWorktree,
  readWritten, seesPushes, showsWithoutFetching } from "./landing-git.mjs";
import { mergesCleanly } from "./landing-merge.mjs";
import { overlapping } from "./landing-peers.mjs";
import { canShow, isIn, samePlace } from "./landing-places.mjs";
import { commitText, readyText, trialText } from "./landing-text.mjs";

// What the end of a turn asks for in one of its places (landing.mjs).
//
// Only finished work is compared (docs/design/2026-12-29-landing-when-ready.md): a branch that is pushed, or
// that its session said is ready in this turn (`acc landing ready`). An end asks for no commit and no merge
// before that, and a peer's commit counts only once its branch is finished too. Where Git shows no push, a
// session that can have forgotten to say it is asked once for each pair of branches that overlap.

// A request is made once a turn: a session that ends again without doing it decided so. Each
// worktree of a turn gets this many, so one place never uses up another's.
const REQUESTS_PER_PLACE = 4;
// As many as fit in one command line on Windows; a session's oldest ones leave first.
const someOf = async (items, test) => { for (const item of items) if (await test(item)) return true; return false; };

const withWritten = (wrote, written) => written.length === 0 ? wrote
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

/** Whether a peer's work of the time `at` is of this session's time: work that was over before is ordinary Git history. */
const currentFor = ({ mine, open }) => (id, at) => open.has(id) || Date.parse(at) >= Date.parse(mine.since)
  // It was open when this session began a turn, and can have ended since.
  || (mine.met ?? []).includes(id);

/**
 * What is finished of the `records` one session has for one branch, newest first: what it landed and what it left there.
 * It is finished where the session said so, where a push of that branch brought it to a remote, or, where Git shows
 * no push, where the session ended and nobody is left to say it. In a worktree an open session works in now, that
 * session says it. The files are those of all records: Git tells later which commits the finished one holds.
 */
function finishedIn({ here, state, open }) {
  let sees;
  const taken = worktree => [...open.keys()].some(id => isIn(state.sessions[id], worktree)
    || (state.sessions[id]?.places ?? []).some(place => samePlace(place.worktree, worktree)));
  return async records => {
    let whole = null, part = null;
    for (const item of records) {
      const pushed = item.ready === true ? null : await pushedPart(here, item);
      if (item.ready === true || pushed === item.commit
        || (!open.has(item.id) && !taken(item.worktree) && !(sees ??= await seesPushes(here)))) { whole = item.commit; break; }
      part ??= pushed;
    }
    // The newer of the two: what was pushed counts only where it holds all that is finished otherwise.
    const commit = part !== null && (whole === null || await contains(here, whole, part)) ? part : whole;
    return commit === null ? null : { ...records[0], commit, commits: [...new Set(records.flatMap(item => item.commits))] };
  };
}

/** The landed commit to try a merge with first, with how many files both sides changed; null when none is due. */
async function mergeDue({ here, shared, own, uncommitted, state, mine, sessionId, open, offered }) {
  const changed = new Set([...own.files, ...uncommitted]);
  const isCurrent = currentFor({ mine, open }), finished = finishedIn({ here, state, open });
  const branches = new Map();
  for (const [id, entry] of Object.entries(state.sessions)) {
    if (id === sessionId) continue;
    for (const record of [...entry.landed, ...entry.left]) {
      if (record.commonDir !== here.commonDir || samePlace(record.worktree, here.worktree)
        || record.branch === here.branch || !isCurrent(id, record.at)) continue;
      const key = `${id} ${record.branch}`;
      branches.set(key, [...branches.get(key) ?? [], { id, ...record, checked: entry.checked }]);
    }
  }
  const time = item => Date.parse(item.at);
  const work = [...branches.values()].map(records => records.sort((a, b) => time(b) - time(a)))
    .sort(([a], [b]) => time(a) - time(b));
  let shows;
  for (const records of work) {
    // The recorded names answer for most landings without asking Git. A trial the session was asked
    // for this turn and declined leaves the next one to offer, unless that one brings the declined
    // commit along under another id.
    if (!records.some(item => item.files.some(file => changed.has(file)))) continue;
    const item = await finished(records);
    if (item === null || offered.includes(item.commit) || await someOf(offered,
      async commit => await contains(here, commit, item.commit) && !await contains(here, commit, here.head))) continue;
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

/**
 * The commits of a branch that its session said is ready, whoever made them, with their files. A commit that another
 * session made stays that session's where it came in by a merge, or where that session was seen to make it on another
 * branch: this one was then made from that branch or moved forward to it. This branch under a name it had then is this one.
 */
async function readDeclared({ here, shared, state, sessionId, wrote }) {
  const all = await readBranchCommits(here, { shared });
  if (all === null) return null;
  const peers = Object.entries(state.sessions).filter(([id]) => id !== sessionId).map(([, item]) => item);
  // What this session was seen to make is its own, whoever else made the same.
  const made = new Set(peers.flatMap(item => item.wrote));
  for (const commit of wrote) made.delete(commit);
  let commits = all;
  if (all.some(commit => made.has(commit))) {
    const ownLine = new Set(await readBranchCommits(here, { shared, ownLine: true })), wasThis = await readNames(here);
    const onThis = new Set(), elsewhere = new Set();
    for (const peer of peers) {
      for (const record of [...peer.landed, ...peer.left]) {
        if (record.commonDir !== here.commonDir) continue;
        const seen = wasThis(record.branch, Date.parse(record.at)) ? onThis : elsewhere;
        for (const commit of record.commits) if (peer.wrote.includes(commit)) seen.add(commit);
      }
    }
    commits = all.filter(commit => !made.has(commit)
      || (ownLine.has(commit) && (onThis.has(commit) || !elsewhere.has(commit))));
  }
  return { commits, files: await filesOf(here.git, commits) };
}

/** The peers' branches to ask about whether this one is finished: those it overlaps with, each once. */
async function forgotten({ place, here, state, mine, wrote, sessionId, openOf }) {
  if (await seesPushes(here)) return [];
  const shared = await readShared(here);
  if (isSharedBranch(here.branch, shared)) return [];
  const known = (mine.nudged ?? []).filter(pair => pair.commonDir === here.commonDir && pair.branch === here.branch)
    .map(pair => pair.peer);
  const files = async () => {
    const fresh = place.start.uncommitted === null ? []
      : changedSince(place.start.uncommitted, (await readUncommitted(here))?.marks ?? null);
    return [...(await readOwnCommits(here, { wrote, shared })).files, ...fresh];
  };
  return (await overlapping({ here, shared, state, sessionId, known, files,
    isCurrent: currentFor({ mine, open: await openOf() }) }))
    .map(peer => ({ commonDir: here.commonDir, branch: here.branch, peer }));
}

const NOTHING = { text: null, wrote: null, landing: null, left: null };

/**
 * What the end of a turn asks for in one place, if anything, and what it lands there. `requests` are the
 * turn's requests so far, in every place.
 */
export async function decide({ place, here, state, mine, sessionId, openOf, canHold, deadlineAt, at }) {
  const { turn } = mine;
  // A detached HEAD has no branch to commit on or to offer.
  if (here.branch === null) return NOTHING;
  // A branch said to be ready is judged also where its place has no start: a hook can run out of time.
  const written = place.start ? await readWritten(here, place.start.log) : [];
  const wrote = withWritten(mine.wrote, written);
  const declared = (turn.ready ?? []).some(item => samePlace(item.worktree, here.worktree) && item.branch === here.branch);
  // A commit that landed without the word lands again with it.
  const landed = mine.landed.some(item => item.commit === here.head
    && (!declared || (item.ready === true && item.branch === here.branch)));
  // A push can come turns after the commits it brings, and by the user's hand between two turns: the first
  // end that finds this head pushed judges it.
  const pushed = (declared || !landed) && wrote.length > 0 && await isPushedHead(here);
  const finished = declared || pushed;
  const recordOf = own => ({ commit: here.head, at, ...own, worktree: here.worktree, branch: here.branch,
    commonDir: here.commonDir });
  // A place the turn only measured has nothing new without a commit written there or a finished branch: what is
  // uncommitted there can be anybody's, so it is never asked for.
  if (place.measured && written.length === 0 && !finished) return NOTHING;
  // Unfinished work is neither asked about nor offered to a peer.
  if (!finished) {
    // Two sessions in one worktree: these commits can be the other's.
    const shares = written.length > 0
      && (await readPeers({ here, state, open: await openOf(), deadlineAt })).inside;
    if (shares) return NOTHING;
    // It is an aid: where it cannot be found out, the turn ends.
    const nudged = canHold && !place.measured && canShow(here.worktree) && !turn.requests.some(hold => hold.nudged
      && samePlace(hold.worktree, here.worktree))
      ? await forgotten({ place, here, state, mine, wrote, sessionId, openOf }).catch(() => []) : [];
    if (nudged.length > 0) {
      return { text: readyText(here.worktree), request: { worktree: here.worktree, commonDir: here.commonDir, nudged } };
    }
    // What the session leaves here counts once the branch is pushed or, where no push is seen, the session ended.
    const own = written.length === 0 ? null : await readOwnCommits(here, { wrote, shared: await readShared(here) });
    return { ...NOTHING, wrote, left: own?.commits.length > 0 ? recordOf(own) : null };
  }
  const shared = await readShared(here);
  // What is said to be ready is the branch, also what an earlier session or the user committed there.
  const own = (declared ? await readDeclared({ here, shared, state, sessionId, wrote }) : null)
    ?? await readOwnCommits(here, { wrote, shared });
  const holds = canHold && !isSharedBranch(here.branch, shared) && canShow(here.worktree);
  // What is uncommitted beside a pushed branch is the next work; beside a declared one it was left behind.
  const dirty = holds && declared ? await readUncommitted(here) : null;
  const fresh = place.start && place.start.uncommitted !== null && !place.measured
    ? changedSince(place.start.uncommitted, dirty?.marks ?? null) : [];
  if (own.commits.length === 0 && fresh.length === 0) return { ...NOTHING, wrote };
  const open = await openOf();
  const peers = await readPeers({ here, state, open, deadlineAt });
  // Two sessions in one worktree: neither one's work can be told from the other's.
  if (peers.inside) return NOTHING;

  const asked = turn.requests.filter(hold => !hold.nudged && samePlace(hold.worktree, here.worktree));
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
  return { ...NOTHING, wrote, landing: lands ? { ...recordOf(own), ...declared && { ready: true } } : null };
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
