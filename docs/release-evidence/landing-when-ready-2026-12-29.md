# Landing asks only about finished work: development evidence

This records the change and its development candidate. It is not a published release. The design
is in [docs/design/2026-12-29-landing-when-ready.md](../design/2026-12-29-landing-when-ready.md).

## Change

- Where Git shows what was pushed, a session is asked nothing before a remote-tracking branch is at its
  HEAD, and its commits land only then. A peer's commit counts only when a remote-tracking branch has it.
- Each pushed head is judged once, also when the push came turns after its commits or between two turns.
- A checked pair is asked about again only when Git finds that the two no longer merge without a conflict.
- Without a remote, or in a clone of a single branch, the end of a turn still counts as the end of the work.
- The store contract and the landing state file do not change.

## Tests

`packages/hook-runner/test/landing-pushed.test.mjs` runs real Git with a bare remote. Six of its eight
tests fail on the source of 0.19.0; the others hold a clone that cannot show a push and a shared worktree.
No benchmark run was made for this change.

## Development candidate

- Source: clean commit `35959434b6db282a4005ae31c1c7b4f4cecb816b`.
- `agents-can-communicate-0.19.0.tgz`, 751,246 bytes, 431 files.
- SHA-256: `7a495202ea78230cb6a89469cd3bef72186eb87eb613a891ed58f0fe6cbeb991`.
- The exact archive passed `scripts/verify-package.mjs`.

The exact archive was installed with an isolated home and data home on macOS. Two Claude Code sessions
(Sonnet, print mode with streamed input, one process each for all its turns) worked in two worktrees of one
repository with a bare remote, on tasks that change the same line:

- four turns that ended without a push, three of them with commits, got no landing request in either session;
- the first session's push got none either, and its commit landed;
- the second session's push got one trial request. The two could not merge otherwise, so the agent merged the
  peer's commit, pushed its branch again without forcing, and said which commit has to be merged first. The
  two pushed branches then merged without a conflict.
