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
- A pair of commits counts as checked only when Git finds that the two merge without a conflict once
  the turn ends. Git runs that check, in both orders, in a temporary repository of ACC's own that
  borrows the repository's objects and shallow boundary and reads no configuration of the repository,
  the user or the system; a repository with merge settings of its own gets no check. A checked pair, recorded by either session, is not asked about again
  while later commits on each side leave the other side's files alone. A declined trial records nothing.
- The agent checks its final branch with a trial merge in each order. Each worktree of a turn has its
  own four requests. The path in the text is marked as only a directory name.
- The store contract does not change. Entries of the first landing version are read; their `home`
  stays, so a session still on that version during an update reads its own entry.

## Development candidate

- Source: clean commit `7485c4bba42d987d0a2dad14716ce587bdd5750d`.
- `agents-can-communicate-0.18.0.tgz`, 748,620 bytes, 431 files.
- SHA-256: `a9444fe1b982b933e7a14176b20167d9015f0b9e2cae578eeb37c00d52cc6f24`.
- The exact archive passed `scripts/verify-package.mjs`.

The exact archive was installed with an isolated home and data home on macOS with Node 24.22.2.
Two Claude Code sessions in print mode were opened in one folder that held two repositories, with
tasks in two worktrees of one repository that changed the same function:
- with no overlap in time, the second session was asked nothing;
- with overlap, the first to finish landed its commit. The second got the trial request naming
  its worktree, kept its branch free of the peer's commit, and changed its branch so that the two
  branches merged cleanly in both orders. The merged result passed its tests, 3 of 3, and the
  checked pair was recorded after ACC's own check found that the two merge cleanly. Earlier
  archives of this branch gave the same result with each task finishing first.

Codex was not run end to end: its hook trust needs an interactive confirmation.

## Tests

- `packages/hook-runner/test/landing-parent.test.mjs`: sessions opened above the repositories,
  peers in another repository, a path that cannot be shown, measured places, and the order of
  worked and measured places.
- `packages/hook-runner/test/landing-checked.test.mjs`: checked pairs from either side and later
  commits on other files, a declined trial, no object written to the repository (also for a
  criss-cross merge, where Git makes a merge base of its own), no merge driver run and no check where
  one is set, attributes outside the commits, one-sided attributes in the reverse order, a shallow
  clone, a binary default merge, fast-forward only, an attributes file that is a pipe or larger than
  1 MiB, and a repository path with a list
  separator and a line end.
- `packages/hook-runner/test/landing-state.test.mjs`: the first version's state, recent places
  and kept landings.
- Updated landing, guest, place, write and text tests for the trial merge and the stricter path
  alphabet. Each review fix had a test that failed first; mutations of the checked pairs, measured
  places, the place order, the first version's home, the early visit and the start-first
  measurement each make a test fail.
