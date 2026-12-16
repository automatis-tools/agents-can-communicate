# Landing: development evidence

## Development candidate

- Source commit `acb156c37aa77627812191bc40116ec8e383d6b3`, built from a clean worktree. This
  development build shares the version number of the published 0.16.1 and is not that release.
- Archive `agents-can-communicate-0.16.1.tgz`, 726,288 bytes, 425 entries.
- SHA-256 `bc54de3ef4da3e8a0e15bb05b85855d5910f0267bbb768571d951a34bb370713`.
- The exact archive passed `scripts/verify-package.mjs` on macOS arm64.

## Claude Code

The same archive ran on macOS arm64 with real Claude Code 2.1.349 in print mode: fifteen pairs of
sessions, each session in its own worktree of one repository, with `acc landing on` and nothing
about ACC or the other session in either task.

- In every pair the session that finished first was asked once to commit, and did.
- In fourteen pairs both sessions had changed a common file. The second was asked to merge the first
  one's commit, read it, merged it and resolved the conflicts. In one of these it was also asked to
  commit first.
- In one pair the sessions changed different files. No merge was asked for.
- All fifteen pairs of branches merged afterwards with plain `git merge` and no conflict.

An earlier build showed a session that ran `acc finish` before its turn ended, and so was neither
held nor recorded as landed. Landing now follows the client instead of the ACC session.

## Not observed

- Codex. Its adapter answers a Stop hook with the same `block` decision; no real Codex session has
  been seen to follow it.
- Windows and Linux with a real client.
- An interactive Claude Code session, and one with several user turns. Tests with real Git worktrees
  cover several turns.
