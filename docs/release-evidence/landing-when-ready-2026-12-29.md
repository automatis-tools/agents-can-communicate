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
No run with real clients and no benchmark run was made for this change.

## Development candidate

CANDIDATE
