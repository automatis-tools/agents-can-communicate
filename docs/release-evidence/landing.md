# Landing: development evidence

## Development candidate

- Source commit `fbab2f937ffa7429f4babf2de72e2ebe0bf49c0e`, built from a clean worktree. This
  development build carries the version number 0.17.0 and is not that release.
- Archive `agents-can-communicate-0.17.0.tgz`, 731,472 bytes, 426 entries.
- SHA-256 `d2e972c4e28c663fc9715833bc0b3acf2ed075b1ac7b85c4ca64bdd421e8cd8a`.
- The exact archive passed `scripts/verify-package.mjs` on macOS arm64.

## Claude Code

The archive above ran on macOS arm64 with real Claude Code 2.1.349 in print mode: two pairs of
sessions, each session in its own worktree of one repository, with `acc landing on` and nothing
about ACC or the other session in either task. In both pairs the first session to finish was asked
once to commit, and the second was asked once to merge that commit. Both did, and the branches
merged afterwards with plain `git merge` and no conflict. The tests of both tasks passed on the result.

The same two pairs ran on the archive before this one, with the same requests and the same result. It
differs only in how the time limit for noting a turn's start is calculated. An earlier run on that
archive is not counted: the check after the sessions could not read the new form of the state file, so
its branches were not judged.

Fifteen pairs ran the same way on an earlier archive, before the review changed how landing finds a
session's own work and how it reads Git: commit `acb156c37aa77627812191bc40116ec8e383d6b3`, SHA-256
`bc54de3ef4da3e8a0e15bb05b85855d5910f0267bbb768571d951a34bb370713`.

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
