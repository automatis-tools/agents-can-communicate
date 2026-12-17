# Landing: development evidence

## Development candidate

- Source commit `05039fc91d1d3f4ac4ae814a22754aaf3f682233`, built from a clean worktree. This
  development build carries the version number 0.17.0 and is not that release.
- Archive `agents-can-communicate-0.17.0.tgz`, 732,447 bytes, 426 entries.
- SHA-256 `92e0e53c3233ee2ef8e51f32477175b90bd747ae3fd88b6d50df862cfba5dc87`.
- The exact archive passed `scripts/verify-package.mjs` on macOS arm64.
- The real clients below ran the archive before it: commit `e01324587b61d48ebe179f7199ca1aa17a481655`, SHA-256
  `8d5ae0f8b8b21d2b38999c3993550bd888afba7e9c3bd80f8a02a9412a79480d`. The two differ in one file, the
  text of `docs/CLI.md`, which says since then that Codex was observed.

## Claude Code

That archive ran on macOS arm64 with real Claude Code 2.1.349 in print mode: two pairs of
sessions, each session in its own worktree of one repository, with `acc landing on` and nothing
about ACC or the other session in either task. In both pairs the first session to finish was asked
once to commit, and the second was asked once to merge that commit. Both did, and the branches
merged afterwards with plain `git merge` and no conflict. The tests of both tasks passed on the result.

The same two pairs ran on three archives before this one, between rounds of review, with the same requests
and the same result. One more run is not counted: the check after the sessions could not read the new
form of the state file, so its branches were not judged.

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

## Codex

The same archive ran with real Codex CLI 0.178.0 in `codex exec`, in an isolated home and throwaway
repositories, without Codex's approvals, sandbox and review of hook trust. Four pairs of sessions started
at the same time in two worktrees, each pair with two small tasks on the same two files. In two pairs the
other session was Claude Code, in two it was Codex.

- All six Codex sessions were held at their Stop hook at least once and continued the turn. The three asked
  to commit did.
- In two pairs both tasks could hold together. The Codex session that finished second read what the merge
  brings, merged it and resolved the conflict. Both branches merged afterwards with plain `git merge`, and
  the tests of both tasks passed on the result.
- In two pairs the tasks contradicted each other by mistake: one changed the greeting that the other had to
  keep. Codex read the peer's commit, did not merge it and said why. It was asked once more, as designed,
  and ended the same way. Those branches still conflict.

## Not observed

- An interactive Codex session, and one whose hooks were trusted by a person.
- Windows and Linux with a real client.
- An interactive Claude Code session, and one with several user turns. Tests with real Git worktrees
  cover several turns.
