# Landing for sessions opened above their repositories: development evidence

This records the change and its development candidate. It is not a published release. The design
is in [docs/design/2026-12-20-landing-parent-folders.md](../design/2026-12-20-landing-parent-folders.md).

## Change

- A session's places are the Git worktrees its turns start in, run tool calls in and write files
  to, and its last eight places. A session opened in a folder that holds several repositories is
  judged in each worktree it works in; before, it had no worktree of its own and was never judged.
- A recent place that a turn does not otherwise come to is only measured: a commit written there
  counts as the turn's, an uncommitted change does not.
- Another session silences a place only while it works in that worktree. A peer counts in a
  repository only when it worked there.
- The second session to finish no longer merges the peer's commit into its branch. It tries the
  merge in a temporary detached worktree and changes its own branch until both merge cleanly in
  either order. Where its branch needs the peer's commit, it says which one must be merged first.
- A checked pair of commits, recorded by either session, is not asked about again while later
  commits on each side leave the other side's files alone.
- The store contract does not change. Entries of the first landing version are read; their `home`
  stays, so a session still on that version during an update reads its own entry.

## Development candidate

- Source: clean commit `acc14f236da824d9125e66e37bf97420daeafa1e`.
- `agents-can-communicate-0.18.0.tgz`, 744,745 bytes, 430 files.
- SHA-256: `520b9ba78ec02f1705a94ac5290557b7291faa7bcf3e4adb0e27fe1f373cffb8`.
- The exact archive passed `scripts/verify-package.mjs`.

The exact archive was installed with an isolated home and data home on macOS with Node 24.22.2.
Two Claude Code sessions in print mode were opened in one folder that held two repositories, with
tasks in two worktrees of one repository that changed the same function:
- with no overlap in time, the second session was asked nothing;
- with overlap, the first to finish landed its commit. The second got the trial request naming
  its worktree, kept its branch free of the peer's commit, and changed its branch so that the two
  branches merged cleanly in both orders. The merged result passed its tests, 3 of 3, and the
  checked pair was recorded. Run twice, once with each task finishing first, with the same result;
  the first of these runs used the archive of the commit before the last fix, which changes only
  turns with no place to judge.

Codex was not run end to end: its hook trust needs an interactive confirmation.

## Tests

- `packages/hook-runner/test/landing-parent.test.mjs`: sessions opened above the repositories,
  peers in another repository, a path that cannot be shown, measured places, and the order of
  worked and measured places.
- `packages/hook-runner/test/landing-checked.test.mjs`: checked pairs from either side and later
  commits on other files.
- `packages/hook-runner/test/landing-state.test.mjs`: the first version's state, recent places
  and kept landings.
- Updated landing, guest, place, write and text tests for the trial merge and the stricter path
  alphabet. Each review fix had a test that failed first; mutations of the checked pairs, measured
  places, the place order, the first version's home, the early visit and the start-first
  measurement each make a test fail.
