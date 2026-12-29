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
asked nothing, neither to commit nor to try a merge, and its commits do not land. A session is asked only
about a peer's branch that is finished too, so whoever finishes second makes the two merge.

**Pushed.** At the end of a turn ACC looks whether a remote-tracking branch is at the worktree's HEAD. Git
moves that ref on every push, so ACC reads no command and asks no network.

- The first end of a turn that finds a head pushed judges it, once. The push can come turns after its
  commits, after the person approved the work, and the person can push it between two turns.
- What is uncommitted beside a pushed branch is the next work. Nobody is asked to commit it.
- When the trial gives the pushed branch a new commit, the session is told to push that branch again
  where its user lets it push, without forcing.

**Said to be ready.** A repository can be local, or its branches can be merged without a push. There only the
session knows when it is finished. It runs `acc landing ready` in the worktree of its branch, or names that
worktree with `--worktree`.

- The word counts for the running turn. What the trial changes in that turn is a part of the finished
  branch. The next turn is new work, and its end is silent until the session says it again.
- Said again without a new commit, it compares the branch with those that were finished since.
- When the turn left its own changes uncommitted in that worktree, the session is asked to commit them.
- The command takes the session's own pair from the hook header, like every command of a participant.
- A session in a repository that has several worktrees and shows no push is told of the command once, with
  the first turn, and again when its context starts anew. A clone that keeps only one branch
  (`--single-branch`, which `--depth` implies) shows no push either. In other repositories the push says it,
  and the skill names the command.

**A pair that was checked is asked about again only when Git finds a conflict.** Before, any later
change to a common file was enough. ACC now makes the merge itself, in its own temporary repository, as
it already did to record a check.

## Alternatives

- Taking the end of a turn for the end of the work in a local repository. The person ruled this out: it
  interrupts there as it did elsewhere, only less often with the rule for checked pairs.
- Speaking in a local repository only when Git finds a conflict. It still comes in the middle of the work.
- Reading `git push` and `gh pr create` from the agent's shell commands. A command can be written in
  many ways, and the person can push by hand. The ref says the same for each of them.
- Holding a push until the trial is made. ACC would refuse a tool call, which it never does.

## Limits

- A session that never pushes and never says it is ready is not compared, and its peers do not learn of it.
- After a push the request comes just after it. If the branch has to change, that is one more push.
- A rebased branch no longer holds the commit that was checked, so it is asked about again.
- Two branches that merge without a conflict can still break each other. The first trial runs the tests of
  both; later work that still merges cleanly does not repeat them.
- Pi's sessions have no CLI arguments of their own, so they cannot say it; a push still counts.
- The benchmark figures were measured with 0.19.0, whose sessions were asked at the end of every turn. Its
  repositories have no remote, so there a session now has to say it is ready. It was not run again.
