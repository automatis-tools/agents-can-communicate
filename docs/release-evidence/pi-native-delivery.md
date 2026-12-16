# Pi adapter: development evidence

## Development candidate

- Source commit `de7a97fda01a158e8c1bea4f36159ca228547467`, built from a clean worktree.
  It adds the live-delivery capture below, the fixes for #471, #472, #474 and #475, and the
  documentation to the previous candidate. This development build shares the version number of the
  published 0.16.1 and is not that release.
- Archive `agents-can-communicate-0.16.1.tgz`, 720,708 bytes, 422 entries.
- SHA-256 `e63f13074072488e40f78a81620a4986374042b1eef60c4d81dedc6c6809887f`.
- The exact archive passed `scripts/verify-package.mjs` on macOS arm64.
- The same archive passed the six scripted runs of the previous candidate with real Pi 1.8.0 and
  1.10.0. They use RPC mode and a local model stand-in.

## Live capture on macOS, 2026-12-16 (#468)

Interactive Pi sessions ran in a terminal, in an isolated home, with GPT-6.2 Sol through a ChatGPT
plan. The home, the sign-ins and the stores were removed afterwards. Build D is the source of the
certification capture. The candidate differs from it in the certification files, one sentence of
the compatibility document, and two changes from the review: a wake that the sandbox refuses after
a passed health check reports `transport_permission_denied`, and the extension reads its version in
place. A unit test covers the first change, and the scripted runs above cover the second.

| Build | SHA-256 | State |
|---|---|---|
| A, from `886abb3f` | `6b1fc85f5d7e1c2e9b16b5697d3757fb41abec94abfa0da4d4024b1597d4abd4` | before #472, #474 and #475 |
| B, from `d3b90b1f` | `5425115eb554034acd93338bcc40bc159ad70ace49819e9e378fb09a991f0d12` | before #474 and #475 |
| C, from `61bb4602` | `993c06e4bc87c88078d61fc5b314fb35e6997db8829c285dfe88fefc445ab763` | before #475 |
| D, from `253232f2` | `4bb03abeadbdb398c821271d4f69c11140dfd47e0c99922d0fdbbbf07754a059` | all fixes |

- **Seven delivery cases, build D, Pi 1.8.0 and 1.10.0, all passed:** idle wake, a message during a
  run, reply, repeated send, closed session, exact session of two, and resume. The 1.8.0 run is the
  certification capture.
- **Full scenario, build D, Pi 1.8.0 and 1.10.0, all checks passed:** a note waited for the next turn
  and was shown once; a shell write to a file under a guarded claim was refused; a write to a free
  file ran; the end was recorded as `quit`; the resumed session answered the queued question and
  woke again. The guard refused `edit` on 1.10.0. On 1.8.0 the model saw the claim and did not try
  the `edit`; the guard refused it there on build C.
- **Claude Code 2.1.349 and Pi 1.10.0, build D:** each session asked the other one through ACC. Each
  question woke an idle session, and each answer reached the sender.
- **Codex 0.178.0 and Pi 1.10.0, build B:** a live Codex session asked Pi. The sandbox refused the
  connection, the Codex model asked the user to approve the same send, and Pi woke and answered. Pi
  asked Codex, and Codex took the question in its shared local service and answered. With ACC's own
  permission profile the send to Pi needed the same approval.
- **Sessions that closed themselves (#472), Pi 1.10.0, 20 sessions with three small tasks each:** with
  the text of build A the model called `acc_finish` in 10 sessions, and 30 of 60 checks after a task
  found the session unavailable. With the text of build B there was no such call, and all 60 checks
  found the session available.
- **Network rule (#474), Codex 0.178.0:** the rule that Pi caused let a sandboxed command reach Pi's
  port through Codex's proxy. ACC's direct connection was refused with the rule and without it. On
  build D an ACC update removed the rule, and so did an install that named Codex.
- **Slow version check (#475):** with a real Pi whose `--version` answered two seconds late, build C
  left 12 of 12 new sessions without live delivery, and build D gave it to 12 of 12. It also gave it
  to all of 28 ordinary new sessions on a busy machine.
- **Profile, build D:** an update from a local registry changed only `launcher.json` in the extension
  directory. Removal deleted that directory. No other file of the Pi profile changed. An empty
  `acc-wake` directory remains after removal.

Not captured: a packed run on Windows or Linux, and models other than the one named.

## Previous candidates

### Turn, guard and session hooks

- Source commit `24011498253fd362e465ae90d7f8c5524148f70a`, built from a clean worktree.
  It adds Pi's turn, guard and session hooks to the candidate below. This development build
  shares the version number of the published 0.16.1 and is not that release.
- Archive `agents-can-communicate-0.16.1.tgz`, 717,650 bytes, 421 entries.
- SHA-256 `d502f10736b0513362cf41807e15d0784595adc5f42f122ffe28cc931f9d3fd2`.
- The exact archive passed `scripts/verify-package.mjs` on macOS arm64.
- The same archive ran with real Pi 1.8.0 and 1.10.0 on macOS arm64, three runs each, every run
  from an empty home and ACC store. Pi ran in RPC mode against a scripted local model, and the
  peer was an ACC CLI session. All six runs passed. This is a development check, not a
  certification capture.
- Four runs covered the hooks:
  - peers saw the session before its first prompt, as guarded and managed;
  - a note reached the model in the next turn, once;
  - a question woke the idle session, and that turn showed its body once;
  - a guarded claim stopped `write` and `bash` before a file changed, and other calls ran;
  - `/new` and exit closed the session with their reasons, on end of input and on `SIGTERM`.
    Pi exited within about 0.3 seconds.
- Two runs repeated the earlier scenario: wake, reply, `SIGKILL`, a queued question, resume and
  a new wake.
- Focused tests cover a late end from a replaced launch, an end forged from a launch's public
  name or by another client's hook, an end that overtakes its registration, a reload, a first
  version probe that fails, and a hook that cannot run or fails after its answer.

### Pi native delivery on ACC 0.16.1

- Source commit `b679f63aa60881f50c03a5753320891237844bcd`, built from a clean worktree.
  It is the Pi adapter on main after ACC 0.16.1. This development build shares the version number
  of the published 0.16.1 and is not that release.
- Archive `agents-can-communicate-0.16.1.tgz`, 709,667 bytes, 415 entries.
- SHA-256 `d02f21f961d0dd6574413aafc85279a4813a52b32d3d8ec498f24779964ef3d5`.
- The exact archive passed `scripts/verify-package.mjs` on macOS arm64.
- The same archive ran with real Pi on macOS arm64, three times with Pi 1.8.0 and once with
  Pi 1.10.0, each from an empty home and ACC store, and passed every time. Pi ran in RPC mode
  against a scripted local model, and the peer was an ACC CLI session. The first session of the
  project attached; a question woke it while idle (`woken`, `live-adapter`), and Pi read the
  body from its inbox and replied. After `SIGKILL` the next question stayed queued. With the
  native binding file then deleted, the resumed session kept its address, read the queued
  question and replied, and the next question woke it again. This is a development check, not a
  certification capture.
- An earlier archive, from `a0b9c6243ae6ca676d9144efa7f2f1d6a7ac03db`, passed 21 of 22 such
  runs. One, made while a full test suite loaded the machine, timed out waiting for the reply to
  the first wake. Its log was not kept, so the cause is not proven. 138 more first wakes, 22 of
  them beside the full suite, and 400 wakes sent at random moments of a Pi turn all arrived.
  Pausing the Pi process while the peer sent gave the same symptom: the 1.5 second offer
  expired, the question stayed queued (`recipient_unavailable`), and Pi read it and replied at
  its next turn.
- An earlier run of this scenario exposed a defect: Pi creates a project's session directory with
  the first saved entry, so the first session in a new project got a random inbox and no wake.
  The candidate fixes it.
- Focused tests covered:
  - an enrolled session that keeps its inbox after its native binding is cleared, and a running
    launch that keeps its session and claim;
  - an inbox that exists before the enrollment, and one restored with its binding in another
    workspace, which stay closed;
  - one session ID enrolled in two workspaces, a copied session file that tries the second
    workspace first, and a checkout that declares another workspace after its launch was
    authorized;
  - two launches that enroll one saved file at the same time;
  - a finish retry while a successor is stopped before its session opens, and after a clock
    rollback;
  - recovery that stops at the registration deadline;
  - more silent connections than the wake endpoint holds, opened while a wake sends its body;
  - a first session whose directory does not exist yet.

  Each one failed without its fix.

### Pi enrollment on Reload

- Source commit `a9197fdc3c08cd11a0a898fcf959024c55446f73`, built from a clean worktree.
- Archive `agents-can-communicate-0.16.0.tgz`, 700,518 bytes, 413 entries.
- SHA-256 `1a312579d33a93c6351cd8cec35403cd84cface73d277a9ddf8f7f74d89f1837`.
- The exact archive passed `scripts/verify-package.mjs` on Windows x64 with
  Node 24.18.0, npm 12.2.3, system `tar.exe`, and `ACC_NO_UPDATE_CHECK=1`.
- Focused tests covered enrollment on the first Reload using a real MCP child,
  legacy ownership across workspaces, non-directory workspace links, and
  revocation through multiple successors. The launch that finished could retry
  its handoff, including after an interrupted takeover.
- An isolated Pi 1.8.0 install of the archive passed startup, first Resume,
  authenticated endpoint health, invalid-token rejection, and uninstall. The
  fuller `acc status` discovery smoke exhausted its local Windows budget on both
  this archive and the previous one during the same rerun.
- The archive and all smoke logs are in the Windows temporary directory
  `acc-pi-review-fixes.vO9UDE`.

### Pi enrollment and handoff

- Source commit `59803541cc16f4b6976fa72b83c8d293051bac88`, built from a clean worktree.
- Archive `agents-can-communicate-0.16.0.tgz`, 699,690 bytes, 413 entries.
- SHA-256 `0e8f78edd5b30bbe31606d5d1612b4f8ebeb163e5e2b05b4a52994de2f1eab04`.
- The exact archive passed `scripts/verify-package.mjs` on Windows x64 with
  Node 24.18.0, npm 12.2.3, system `tar.exe`, and `ACC_NO_UPDATE_CHECK=1`.
- An isolated install of the same archive passed the Pi 1.8.0 RPC smoke. A
  persistent startup registered a reachable binding. The first Resume of a
  session saved before ACC was installed registered a second reachable binding
  and passed authenticated health. An invalid wake credential returned HTTP 401,
  and shutdown and uninstall removed the wake records and extension.
- Focused tests covered interrupted and concurrent identity publication,
  preservation of historical inbox ownership, durable inbox reads when wake is
  unavailable, and rejection of stale finish, release, inbox read, and receipt
  acknowledgement calls at the handoff boundary. The new owner could read the
  queued message and retry its finished handoff.
- The archive, verifier output and RPC capture are in the Windows temporary
  directory `acc-pi-handoff-fixes.2kRBFl`.

### Pi inbox ownership and recovery

- Source: clean commit `7bc5ffc9e096acf8ee9834103b71b96776d52e9e`.
- Archive: `agents-can-communicate-0.16.0.tgz`, 697,523 bytes, 411 entries.
- SHA-256: `b4a91ba53c1c98119e9db35caa80f1d2aae93d9b4f368f51ad5a6db951d5a0d7`.
- The exact archive passed `scripts/verify-package.mjs` on Windows x64 with
  Node 24.18.0, system `tar.exe`, and `ACC_NO_UPDATE_CHECK=1`. This covers archive
  contents, certification references, links, clean installation, doctor, a
  non-Git workspace and the install/uninstall smoke.
- The same archive installed offline into an isolated consumer and launched Pi
  1.8.0 in RPC mode with a persistent session. The first status query reported
  a reachable Pi binding. An invalid wake token returned HTTP 401, and uninstall
  removed the extension. The RPC capture is at
  `/tmp/acc-pi-session-fixes.9eX5wj/real-pi-rpc.log`.
- Focused tests covered inbox recovery after losing the wake record, refusal to
  inherit an inbox from a copied session ID, resumption after a still-running
  process released its launch, and equivalent Windows wake directory paths.

### Earlier archives

The package from `300356fa9d1ce021e8418c6ce86f70414814cd6f` was 696,546 bytes
with SHA-256 `c207feaee4404e97a3619d859f48321e6e1a34799f1a436e15a96425f8e415ee`.
It passed Windows package verification and a Pi RPC smoke. Evidence remains
under `/tmp/acc-pi-owner-recorded.tFUDcE/`.

The package from `ed454f0181860a2a4b5c37cdd1d1075a6e630b8e` was 695,916 bytes
with SHA-256 `682a8536008c2329d5a8b68f8042458d20bf8cd75d18acdf9af49b12c2ccd5f2`.
It passed package verification and the Pi RPC smoke. The second status call
reported a reachable binding. Evidence remains under `/tmp/acc-pi-fork-candidate.0LTY18/`.

The package from `88a33991ce10c0f7aadcec500a3e42ca2b0fb6b1` was 692,048 bytes
with SHA-256 `a4531b011955636a566e15e4bc33e6937dd9570bb418af8e8a70338bac3a5dd3`.
It passed Windows package verification and an isolated Pi RPC smoke. The
archive, verifier log and RPC capture remain under `/tmp/acc-pi-final-candidate.Dh0abN/`.

The package from `e1b43167b3e4011f046981d15caf4c483d6094b4` was 691,954 bytes
with SHA-256 `59ce2e2bc4276a2eb8dfcd9ea0d7b44865f3dafd99348a2031c7489e03668967`.
It passed package verification and the same isolated Pi RPC checks. The
archive, verifier log and RPC capture remain under `/tmp/acc-pi-windows-candidate.bOaced/`.

The earlier package from `b5b059620a4960cecdea2be2af5bd300998995b5` had
SHA-256 `325172368f4e795c2ad8e9f49f8192e5462d3df02010b40ead82225f33872c4e`.
It remains available at `/tmp/acc-pi-candidate.NQvdK6/` with its verifier log.

## Real-client observations

A separate experimental local runtime on Windows x64 was used for the
December 6, 2026 exchange between Pi 1.8.0 and Codex 0.174.0. Codex App Server
accepted a request from Pi, and Codex acknowledged it by returning the requested
check string. Pi read the reply from its durable inbox. A separate actionable
question sent by Codex stayed queued with `recipient_unavailable`, and Pi read
and answered it through the inbox. The contributor subsequently reported
successful bidirectional wake checks for Codex ↔ Pi and Claude Code ↔ Pi; the
archive used in those manual checks was not specified.

## Windows validation

After the ACL and fixture cleanup fixes, an elevated run at `5de76020` passed
3,757 tests and skipped 505. A later pre-push run at that commit failed three
tests. Two failures reproduced when the Windows footer runner killed `taskkill`
while its child tree was still running. The current candidate lets the cleanup
finish after the caller's wait expires. One message acknowledgement test returned
empty hook output during the earlier pre-push run. Focused and concurrent reruns
passed, and the test now reports hook stderr on failure.
