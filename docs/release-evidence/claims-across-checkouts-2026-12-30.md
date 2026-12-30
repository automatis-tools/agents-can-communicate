# Claims across checkouts: development evidence

This records the change and its development candidate. It is not a published release. The design
is in [docs/design/2026-12-30-claims-across-checkouts.md](../design/2026-12-30-claims-across-checkouts.md).
The candidate also has the landing change of
[landing-when-ready-2026-12-29.md](landing-when-ready-2026-12-29.md).

## Tests

- `packages/core/test/claim-checkouts.test.mjs`: which claims conflict, the peer that the answer names, and the
  attention items on both sides.
- `packages/core/test/claim-wait.test.mjs`, on a fake clock: a release, a finished session, a lease that ends, a
  release before the wait, another session that is faster, and no writer lock while it waits.
- `packages/cli/test/claim-checkouts.test.mjs`: the command in separate processes, in two worktrees and in one.

## Development candidate

- Source: clean commit `0b1c8d061079cd10ad4d9e573ae0c0518dc92f25`.
- `agents-can-communicate-0.19.0.tgz`, 761,332 bytes, 436 files.
- SHA-256: `3ab0ce002b9a77bfcd9b08b3cf26e1af117441ad1bc0f486352329e3c499688a`.
- The exact archive passed `scripts/verify-package.mjs`.

The exact archive was installed with an isolated home and data home on macOS, with Claude Code (Sonnet, print mode).
Codex was not run.

- **Two worktrees, both sessions change the same line, one turn each.** This is the case that had waited for 270 seconds.
  Both claims succeeded, the second one named the first session, and neither session waited or sent a message. The
  second to finish got one trial request, and the branches then merged without a conflict.
- **Two worktrees and a remote, several turns.** The claims succeeded in the same way. The second push got one trial
  request, and the local branches then merged without a conflict.
- **One checkout.** A session was refused a file that another session held. It repeated the command with `--wait`, got
  the claim when the holder released it after 45 seconds, and committed.
