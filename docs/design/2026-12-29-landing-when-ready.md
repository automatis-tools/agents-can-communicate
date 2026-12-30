# Landing asks only about finished work

Follows [2026-12-16-landing.md](2026-12-16-landing.md) and
[2026-12-20-landing-parent-folders.md](2026-12-20-landing-parent-folders.md). Where this document says
otherwise, it replaces them.

## Why

Landing took the end of every turn for the end of the work. In real use a branch lives for many turns:
the person looks at a result, asks for a change, looks again. A week of ACC 0.19.0 on the author's
machine (2026-12-22 to 2026-12-29, Claude Code transcripts) shows what that costs:

- 164 requests: 114 trial merges and 50 commits. From a trial
  request to the next message, the sessions made 764 model calls and 1,006 tool calls in all, with a median
  of about two minutes and at most twenty. Some of that can be other work the agent went on with.
- 98 of the 114 trial requests went to sessions that had not pushed anything yet.
- One session was asked about the same peer commit 17 times: each of its new commits changed the
  common file again, and that made the earlier check void.
- For 22 trial requests the branches still exist, so the merge could be made again in Git. 19 merged
  without a conflict in both orders, 3 did not.
- Commit requests made agents commit work that the person had not looked at yet.

## Behaviour

**A branch is finished when it is pushed, or when its session says it is ready.** Until then the session is
not asked to commit or to try a merge, and its commits do not land. A session is asked only
about a peer's branch that is finished too, so whoever finishes second makes the two merge.

**Pushed.** At the end of a turn ACC looks whether the remote-tracking branch that a push of this branch moves is
at the worktree's HEAD. Git moves that ref on every push, so ACC reads no command and asks no network. It is the
branch's push destination or its upstream. Where Git names no destination, it is the branch of the same name on
the remote this branch pushes to, as that remote's fetch settings track it. The same commit on another branch or remote is somebody else's push.

- The first end of a turn that finds a head pushed judges it, once. The push can come turns after its
  commits, after the person approved the work, and the person can push it between two turns.
- The end of a turn also notes what the session left on its unfinished branch. A peer is asked about the newest of
  those commits that a push brought to the remote, without another turn of the session: later drafts are left out.
- What is uncommitted beside a pushed branch is the next work. Nobody is asked to commit it.
- When the trial gives the pushed branch a new commit, the session is told to push that branch again
  where its user lets it push, without forcing.

**Said to be ready.** A repository can be local, or its branches can be merged without a push. There only the
session knows when it is finished. It runs `acc landing ready` in the worktree of its branch, or names that
worktree with `--worktree`.

- The word counts for the running turn. What the trial changes in that turn is a part of the finished
  branch. The next turn is new work, and its end is silent until the session says it again.
- It speaks of the whole branch: also of what an earlier session or the user committed there, and of a branch
  whose turn's start no hook could measure in time. For a pushed branch ACC still counts only the commits it saw
  the session make. A commit a peer made
  counts only where this branch's reflog tells it was made on it, also under another name. One that was merged in,
  or that the branch was moved to, stays the peer's.
- Said again without a new commit, it compares the branch with those that were finished since.
- When the turn left its own changes uncommitted in that worktree, the session is asked to commit them.
- The command takes the session's own pair from the hook header, like every command of a participant.
- A session in a repository that has several worktrees and shows no push is told of the command once, with
  the first turn, and again when its context starts anew. A clone that keeps only one branch
  (`--single-branch`, which `--depth` implies) shows no push either. In other repositories the push says it,
  and the skill names the command.

**A session can forget to say it.** Two things make up for that where Git shows no push:

- When an unfinished branch and a peer's branch changed the same file, committed or not, the session is asked
  once whether its branch is ready. An agent that still works on it only ends its turn. The question comes
  once for each two branches, and ACC finds the overlap itself, without a word to the peer.
- What a session left on its branch at the end of its last turn counts as finished once the session ended, unless an
  open session works there now. What others commit there later is not its work.

**A pair that was checked** is asked about again only when a later commit changes a file the other side changed
too, as before. The branch has to be finished again first, so this no longer comes in the middle of the work.

## Alternatives

- Taking the end of a turn for the end of the work in a local repository. The person ruled this out: it
  interrupts there as it did elsewhere.
- Asking again about a checked pair only when Git finds a conflict. It is quieter, but a later change that
  merges cleanly and breaks the peer's work would not be tested.
- Speaking in a local repository only when Git finds a conflict. It still comes in the middle of the work.
- Reading `git push` and `gh pr create` from the agent's shell commands. A command can be written in
  many ways, and the person can push by hand. The ref says the same for each of them.
- Holding a push until the trial is made. ACC would refuse a tool call, which it never does.

## Limits

- A session that answers the question with "not yet", and then forgets the command, is compared only after it ends.
- Work that a session left uncommitted when it ended is not compared: there is no commit to merge.
- With a remote, a branch that is neither pushed nor said to be ready is not compared.
- A branch pushed under another name or to another remote than Git is told is not seen as pushed; its session has to
  say it is ready.
- A commit of an ended session does not count for the next one on its branch once the branch's reflog was
  expired by hand. Git keeps those entries for 90 days, and ACC a session's commits for 30.
- A branch that is deleted here is no longer offered, as before, also while its pull request is open.
- After a push the request comes just after it. If the branch has to change, that is one more push.
- A rebased branch no longer holds the commit that was checked, so it is asked about again.
- Pi's sessions have no CLI arguments of their own, so they cannot say it; a push still counts.
- The benchmark gives each session one task and one turn. There this landing passes 38 of 50 pairs and the one
  that asked at every turn's end 39 (3:4 pairs, p=1), with 0 requests to commit instead of 57. It does not measure
  sessions with many turns.
