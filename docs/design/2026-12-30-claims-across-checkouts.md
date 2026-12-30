# Claims across checkouts

## Problem

A real pair of Claude Code sessions worked in two worktrees on the same line of one file. The second session's
claim was refused, so it asked the first one to release the file and waited in the inbox for 90 and then 180
seconds. The first session had released the file after a few seconds. Two things were wrong:

- The refusal protected nothing. The same path in two worktrees is two files, and landing compares the branches
  when they are finished.
- A release sends no message, so `acc inbox --wait` did not end with it.

## Decisions

- **An advisory claim on a `file:` resource does not conflict between sessions whose checkouts are known and
  differ.** It succeeds and names the peer, so the session still knows of the overlap. Such a claim also raises no
  `claim_conflict` and no `claim_contended`, which tell agents to contact each other.
- **Everything else conflicts as before:** one checkout, a session whose checkout ACC does not know, a guarded claim
  on either side, and every other scheme. There is one port and one deploy lane for all worktrees.
- **`acc claim --wait <seconds>` waits for the resource itself.** It reads where the event log ends, tries the claim,
  and tries again when a claim in its way is released or its lease ends. A release before the wait started is seen by
  the first try. The refusal on the command line names this option.

## Alternatives

- *End `acc inbox --wait` with a release.* ACC does not know which resource a session waits for in its inbox. It
  would have to infer it from intent hints, and a release before the wait would still be missed.
- *Send a message on a release.* It would wake sessions that no longer want the resource.

## Limits

- A session's checkout is the one it was opened in. A session that edits files in a peer's checkout gets the claim
  too; the text says that the peer's claim is on another checkout.
- MCP tools cannot wait. Their refusal keeps its old text.
- Clients without landing get no comparison of the branches later. They still see the peer's name with the claim.
