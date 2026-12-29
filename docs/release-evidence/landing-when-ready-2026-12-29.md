# Landing asks only about finished work: development evidence

This records the change and its development candidate. It is not a published release. The design
is in [docs/design/2026-12-29-landing-when-ready.md](../design/2026-12-29-landing-when-ready.md).

## Change

- A session is asked nothing, and its commits do not land, until its branch is finished: a remote-tracking
  branch is at its HEAD, or the session ran `acc landing ready` in that turn. A peer's commit counts only
  when its branch is finished too.
- In a repository with several worktrees where Git shows no push, a session is told of the command once.
- A checked pair is asked about again only when Git finds that the two no longer merge without a conflict.
- The store contract does not change. The landing state file gains fields that earlier versions ignore.

## Tests

`landing-pushed.test.mjs` and `landing-ready.test.mjs` in `packages/hook-runner/test/` run real Git, the first
with a bare remote. The earlier landing tests now say that a branch is ready before they end a turn.
No benchmark run was made for this change.

## Development candidate

- Source: clean commit `8618270a4d31afcaf59df7d9cbb77fa73fd1334a`.
- `agents-can-communicate-0.19.0.tgz`, 753,859 bytes, 433 files.
- SHA-256: `4d23db555d8973b52d4905465c280ae3fd473ced8dbd70e0fa50e4440d66b463`.
- The exact archive passed `scripts/verify-package.mjs`.

The exact archive was installed with an isolated home and data home on macOS, once for each case below. Two
Claude Code sessions (Sonnet, print mode with streamed input, one process each for all its turns) worked in two
worktrees of one repository on tasks that change the same line. Codex was not run.

- **Local repository, the person checks the work first.** Three turns that committed got no request, and both
  sessions said they had not marked the branch as ready. After the person approved, each session marked its
  branch; the second one got one trial request and merged the peer's commit. The branches then merged without
  a conflict.
- **Local repository, one turn each.** Both sessions marked their branches as ready on their own. The second
  one got one trial request, and the branches then merged without a conflict.
- **Repository with a remote.** Three turns without a push and the first push got no request; the second push
  got one. That session committed the merge and left it unpushed, saying that the person had not checked it.
