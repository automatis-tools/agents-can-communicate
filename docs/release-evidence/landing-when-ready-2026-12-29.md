# Landing asks only about finished work: development evidence

This records the change and its development candidate. It is not a published release. The design
is in [docs/design/2026-12-29-landing-when-ready.md](../design/2026-12-29-landing-when-ready.md).

## Change

- A session is not asked to commit or to try a merge, and its commits do not land, until its branch is finished:
  a remote-tracking branch is at its HEAD, or the session ran `acc landing ready` in that turn. A peer's commit
  counts only when its branch is finished too.
- Where Git shows no push and the repository has several worktrees, a session is told of the command once. It is
  asked once, for each two branches that changed the same file, whether its own is ready. What a session had
  committed when it ended counts as finished.
- The store contract does not change. The landing state file gains fields that earlier versions ignore.

## Tests

`landing-pushed.test.mjs` and `landing-ready.test.mjs` in `packages/hook-runner/test/` run real Git, the first
with a bare remote. The earlier landing tests now say that a branch is ready before they end a turn.

## Benchmark

50 pairs of contradictory tasks, two Claude Code sessions (Opus 5.5) each, on the build of commit `73fcdefa`:
38 pairs pass after a plain merge with 0 conflicts; the landing that asked at the end of every turn passed 39 with
0 (3:4 pairs, exact McNemar p=1). ACC asked for 0 commits instead of 57, and for a trial merge in 44 pairs instead
of 45. All 100 sessions said that their branch was ready without being asked. Each session had one task and one
turn, so this does not measure work of many turns. The protocol and the results are in
[acc-parallact-bench](https://github.com/automatis-tools/acc-parallact-bench).

After that run, a defect was found on a development pair: a branch said to be ready was not judged when the hook
at the turn's start had run out of time. The candidate below has that fix and the changes of the first review: it notes at the end of a turn what a session
left on its unfinished branch, and it takes only a push of the branch itself for its push. It was not run on the
50 pairs.

## Development candidate

- Source: clean commit `29ce5bb83b3262206c3f6cdc745be35eb7a069bb`.
- `agents-can-communicate-0.19.0.tgz`, 756,873 bytes, 434 files.
- SHA-256: `4de2232676487a00c6ce9977207098c15a21889dd60e4a898f9808ee12c1e9dc`.
- The exact archive passed `scripts/verify-package.mjs`.

The exact archive was installed with an isolated home and data home on macOS, once for each case below. Two
Claude Code sessions (Sonnet, print mode with streamed input, one process each for all its turns) worked in two
worktrees of one repository on tasks that change the same line. Codex was not run.

- **Local repository, the person checks the work first.** Three turns that committed got no request to commit or to
  merge. One session was asked once whether its branch was ready, and ended its turn. After the person approved,
  the second session to say it was ready got one trial request. The branches then merged without a conflict.
- **Local repository, one turn each.** The second session to finish got one trial request, and the branches then
  merged without a conflict.
- **Repository with a remote.** Three turns without a push and the first push got no request; the second push got one.
  The two local branches then merged without a conflict.
