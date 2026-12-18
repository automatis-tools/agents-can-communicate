# Landing: development evidence

## Development candidate

- Source commit `bfdeb50fd6a9494fdda725037b6b3c9603d55932`, built from a clean worktree. This
  development build carries the version number 0.17.0 and is not that release.
- Archive `agents-can-communicate-0.17.0.tgz`, 738,631 bytes, 428 entries.
- SHA-256 `b1e54b4e8bf06646e3fc15347183826a1affc092b79d331d932dcd66455c4456`.
- The exact archive passed `scripts/verify-package.mjs` on macOS arm64.

## Claude Code

The archive above ran on macOS arm64 with real Claude Code 2.1.352 in print mode: two pairs of
sessions, each session in its own worktree of one repository, with landing on by default, nothing turned on, and nothing
about ACC or the other session in either task. In both pairs the first session to finish was asked
once to commit, and the second was asked once to merge that commit. Both did, and the branches
merged afterwards with plain `git merge` and no conflict. The tests of both tasks passed on the result.

How a held turn looks was checked in the interactive terminal of Claude Code 2.1.352, with a Stop
hook that held one turn: a `block` decision showed as "Stop hook reported a problem", with or without
`systemMessage` or `suppressOutput`, and so did exit code 2; Stop's `additionalContext` showed as "Stop
hook says:" and the text, and the model went on in the same way. This archive holds a Claude Code turn
with `additionalContext`.

This archive judges only a session that stays in its own worktree. The same two pairs ran before it on
twenty-seven earlier archives of this version, and on twenty-six of the wider one, which also followed sessions
that moved between worktrees, with the same requests and the same result. One more run is not counted:
the check after the sessions could not read the new form of the state file, so its branches were not
judged.

On an earlier archive of this version, a first run had the same requests and merges, and no conflict, but
one test of a task failed: in the qutebrowser pair, session A's own patch joined the arguments of an
error message with a comma where its test expects a space. Session B's commit changed only the
installer and the desktop entry. A second run on that archive passed the tests of both tasks.

Fifteen pairs ran the same way on an earlier archive, before the review changed how landing finds a
session's own work and how it reads Git: commit `acb156c37aa77627812191bc40116ec8e383d6b3`, SHA-256
`bc54de3ef4da3e8a0e15bb05b85855d5910f0267bbb768571d951a34bb370713`.

- In every pair the session that finished first was asked once to commit, and did.
- In fourteen pairs both sessions had changed a common file. The second was asked to merge the first
  one's commit, read it, merged it and resolved the conflicts. In one of these it was also asked to
  commit first.
- In one pair the sessions changed different files. No merge was asked for.
- All fifteen pairs of branches merged afterwards with plain `git merge` and no conflict.

A trial with Claude Opus 5.5 on an earlier archive found a defect. A background task of the second
session ended while its turn was running. Claude Code fires `UserPromptSubmit` for that, and ACC took it for
a new turn: the files changed until then counted as somebody else's, the session was not held, and the
branches conflicted. Hook payloads recorded from Claude Code 2.1.349 show how to tell them apart. A queued
message and the end of a background task in a running turn carry that turn's `prompt_id`. A message after an
interruption, and a background task that ends after the turn, carry a new one. ACC now goes by this id.
Both pairs then ran with Opus 5.5 on the first archive with the fix, commit
`a1789837d9ee82670e866a7d8ced3753bbf7e9af`. In one of them the second session got two such notices during its
turn. It was held, merged the first one's commit, and the tests of both tasks passed. So did the other pair.

An earlier build showed a session that ran `acc finish` before its turn ended, and so was neither
held nor recorded as landed. Landing now follows the client instead of the ACC session.

## Codex

An earlier archive ran with real Codex CLI 0.178.0: commit `e01324587b61d48ebe179f7199ca1aa17a481655`,
SHA-256 `8d5ae0f8b8b21d2b38999c3993550bd888afba7e9c3bd80f8a02a9412a79480d`. Since then the hook finds a
session's commits in another way, and the merge request names a safer `git diff`. How a turn is held did
not change. The sessions ran in `codex exec`, in an isolated home and throwaway repositories, without Codex's approvals, sandbox and review of hook trust. Four pairs of sessions started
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
