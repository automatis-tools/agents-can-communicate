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

**A branch is finished when it is pushed.** At the end of a turn ACC looks whether a remote-tracking
branch is at the worktree's HEAD. Git moves that ref on every push, so ACC reads no command and asks no
network. Until then the session is asked nothing, neither to commit nor to try a merge, and its commits
do not land.

- The first end of a turn that finds a head pushed judges it, once. The push can come turns after its
  commits, after the person approved the work, and the person can push it between two turns.
- A peer's commit counts only when a remote-tracking branch has it. So a session is asked only when
  both branches are finished, and whoever pushes second makes the two merge.
- What is uncommitted beside a pushed branch is the next work. Nobody is asked to commit it.
- When the trial gives the pushed branch a new commit, the session is told to push that branch again
  where its user lets it push, without forcing.

**A pair that was checked is asked about again only when Git finds a conflict.** Before, any later
change to a common file was enough. ACC now makes the merge itself, in its own temporary repository, as
it already did to record a check.

**Where a push cannot be seen, the end of a turn stays the end of the work.** That is a repository
without a remote, or a clone that keeps only one branch of it (`--single-branch`, which `--depth`
implies). There ACC asks for the commit and the trial as before, with the new rule for checked pairs.

## Alternatives

- Reading `git push` and `gh pr create` from the agent's shell commands. A command can be written in
  many ways, and the person can push by hand. The ref says the same for each of them.
- Holding a push until the trial is made. ACC would refuse a tool call, which it never does.
- Asking the agent whether its work is finished. The question itself is a held turn.

## Limits

- The request comes just after the push. If the branch has to change, that is one more push.
- In a repository with a remote, a branch that is merged locally and never pushed is not compared.
- A rebased branch no longer holds the commit that was checked, so its next push is asked about again.
- Two branches that merge without a conflict can still break each other. The trial at the first push
  runs the tests of both; a later push that still merges cleanly does not repeat them.
- The benchmark repositories have no remote and each session works for one turn, so its sessions are
  asked as before. The benchmark was not run again for this change.
