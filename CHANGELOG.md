# Changelog

## Unreleased — time for the Codex service inspection

- **Preparing the Codex service no longer fails on a slow first start.** The inspection runs several commands in a
  row, and all of them had the three seconds of one version probe. On Windows the first inspection took up to 4.6
  seconds, and `acc install` then reported that the service could not be inspected. It now has ten times the probe's
  time, and `ACC_PROBE_TIMEOUT_MS` raises both.
- **The reason is named.** An inspection that runs out of time says so (`service_inspection_timed_out`), and a system
  call that fails is named with its path and code.

| Development artifact | Value |
|---|---|
| Built from | `c81a1958a5519bd9c6ff993d4e6f8226b8062562` |
| Tarball | `agents-can-communicate-0.20.0.tgz`, 762,217 bytes, 436 files |
| sha256 | `da92426794999852872ef04659bab1c7e4a14a9c0a68c968947e28f847aceb23` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/codex-inspection-time-2026-12-30.md).

## 0.20.0 — release candidate

This release carries the work merged to main after 0.19.0: #489 and #490. It keeps store contract 8,
adds no data migration, and Codex keeps trusting ACC's hooks across it. See
[Upgrading](docs/UPGRADING.md#from-0190-to-0200).

- **Landing waits until a branch is finished.** It used to take the end of every turn for the end of the
  work, so sessions that were still working on their branches were asked to commit and to try a merge each
  time a peer committed. A session is now asked for neither until its branch is pushed or it says the branch is
  ready, and only about a peer's branch that is finished too. ACC reads a push from the remote-tracking
  branches.
- **`acc landing ready` is for a branch that is merged without a push.** In a local repository only the session
  knows when it is finished. ACC tells it of the command once, where the repository has several worktrees and
  Git shows no push.
- **A session that can have forgotten to say it is asked once.** Where Git shows no push, that is when its branch
  and a peer's changed the same file: once for each two branches, and an agent that still works on its branch
  only ends the turn. What a session left on its branch when it ended counts as finished. See
  [Landing](docs/CLI.md#landing) (#489).
- **A file claimed in another worktree no longer stops a claim.** The same path there is another file. The claim
  succeeds and names the peer. Sessions of one checkout, guarded claims and resources that are no files conflict
  as before (#490).
- **`acc claim --wait <seconds>` claims a held resource as soon as it is released.** A session that asked for the
  release and waited in its inbox was not told of it. See [Claims](docs/CLI.md#claims) (#490).

| Candidate artifact | Value |
|---|---|
| Built from | `44710a323593ff0231b8cb19558ca270b4fec1b3` |
| Tarball | `agents-can-communicate-0.20.0.tgz`, 761,684 bytes, 436 files |
| sha256 | `0bf4738af0aac0caeb4a6d7795f3d79e52b8a8b4740dd3a5724c923e8eacee87` |

The exact archive passed package verification, the managed-update checks, the upgrade from
published 0.19.0 and runs of real Claude Code and Codex. See
[release evidence](docs/release-evidence/v0.20.0.md) and the development evidence for
[landing](docs/release-evidence/landing-when-ready-2026-12-29.md) and
[claims](docs/release-evidence/claims-across-checkouts-2026-12-30.md).

## 0.19.0 — release candidate

This release carries the work merged to main after 0.18.0: #484, #485, #486 and #487. It keeps store
contract 8, adds no data migration, and Codex keeps trusting ACC's hooks across it. See
[Upgrading](docs/UPGRADING.md#from-0180-to-0190).

- **Landing follows a session into every worktree it works in.** A session opened in a folder that
  holds several repositories was never judged, because it had no worktree of its own. Its places are
  now the worktrees its turns start in, run tool calls in and write files to, and the places of its
  last turns. Each place is judged at the end of the turn; another session there silences only that
  place. A peer counts in a repository only when it worked there (#484).
- **The second session keeps its branch apart where Git allows it.** It tries the merge with the peer's
  commit in a temporary worktree and changes its own branch until both merge cleanly and both tasks
  work, so each pull request merges in either order. Git merges changes to the same or neighbouring lines
  only when one branch holds the other's change: there the session makes and tests the merge in a
  temporary worktree, fast-forwards its branch to it with hooks off and ignored files kept, and says in
  its pull request which commit to merge first. It says so too whenever its branch needs the peer's
  commit to work. A pair of commits counts as checked once Git finds that they merge cleanly, and is not
  asked about again while later commits leave the common files alone. See [Landing](docs/CLI.md#landing) (#484, #486).
- **A turn whose start went unnoted is still judged.** When two sessions started at the same moment,
  the hook that notes a turn's start could run out of time; that turn's end then asked nothing, and
  both sessions finished with uncommitted work (1 of 160 pairs in the landing benchmark). The start is
  now noted at the turn's next tool call, before the tool runs (#487).

| Candidate artifact | Value |
|---|---|
| Built from | `83ac24ac97185c2f64440f89a1278ddd786c9e0c` |
| Tarball | `agents-can-communicate-0.19.0.tgz`, 749,753 bytes, 431 files |
| sha256 | `3d9d39f9837b7afa02dcc36fdf5289ccc631fc4c89fc8bb05f5fce16a282d42c` |

The exact archive passed package verification, the managed-update checks, the upgrade from
published 0.18.0 and interactive runs of real Claude Code and Codex. See
[release evidence](docs/release-evidence/v0.19.0.md) and the
[development evidence](docs/release-evidence/landing-parent-folders-2026-12-20.md).

## 0.18.0 — release candidate

This release carries the work merged to main after 0.17.0: #476, #479, #480, #481 and #482. It
keeps store contract 8, adds no data migration, and Codex keeps trusting ACC's hooks across it.
See [Upgrading](docs/UPGRADING.md#from-0170-to-0180).

- **Parallel sessions finish with branches that merge.** When a Claude Code or Codex session in
  its own worktree ends a turn, landing asks it to commit its work while a peer works in the
  repository, and to merge a peer's landed commit when both changed the same file, while it still
  knows its own task. On 50 task pairs from the ParallACT benchmark, two Claude Code sessions with
  landing left no merge conflicts and both tasks worked in 42 pairs, the same as one session with
  both tasks. Landing is on by default, `acc landing off` turns it off, and ACC itself never
  commits, merges or pushes. See [Landing](docs/CLI.md#landing) (#481).
- **A held Claude Code turn reads as a request, not a problem.** Claude Code shows it as
  "Stop hook says:" and the request (#482).

| Candidate artifact | Value |
|---|---|
| Built from | `f14dcb2a7f69532259d7bdd18abcd633bc042171` |
| Tarball | `agents-can-communicate-0.18.0.tgz`, 739,349 bytes, 428 files |
| sha256 | `f0e48baf61813a4def7c3e06a0ed64b0ed0b817dd2e826fb4c0a66d2fd9de6e3` |

The exact archive passed package verification, the managed-update checks, the upgrade from
published 0.17.0 and an interactive run of real Claude Code and Codex. See
[release evidence](docs/release-evidence/v0.18.0.md) and the
[development evidence for landing](docs/release-evidence/landing.md).

## 0.17.0 — release candidate

This release carries the work merged to main after 0.16.1: #463, #470 and #473. It adds Pi as a
supported client. It keeps store contract 8, adds no data migration, and Codex keeps trusting
ACC's hooks across it. See [Upgrading](docs/UPGRADING.md#from-0161-to-0170).

- **Pi sessions can message Claude Code, Codex and the other clients.** Run
  `acc install --adapter pi`, then open a new Pi session or run `/reload`. ACC supports Pi 1.8.0
  and newer. A question or a request wakes an idle Pi session, and a busy one takes the wake when
  its run ends. Live delivery is experimental, on by default, and a woken session spends tokens
  (#463, #468, thanks to @harukaka-765).
- **Pi shows pending messages at its next turn and respects guarded claims.** It refuses `write`,
  `edit` and `bash` calls that would change a file another session holds with a guarded claim.
  ACC records why a Pi session closed (#465, #466, #467).
- **A send from Codex to Pi asks for approval.** Codex's sandbox blocks the local address where Pi
  receives. ACC reports `transport_permission_denied` and how to retry, and adds no network rule
  to Codex for Pi (#471, #474).
- **A session stays reachable after one task ends.** The description of `acc_finish` now says that
  the tool closes the session to its peers, and what to use after an ordinary task (#472).
- **A new Pi session gets live delivery before its first prompt** even when `pi --version` is slow
  (#475).
- **MCP agents can take a guarded claim.** `acc_claim` accepts `enforcement: "guarded"` (#466).
- **On Windows, ACC runs the Git that `PATH` installs.** A `git.exe` inside a checkout no longer
  runs in its place.

| Candidate artifact | Value |
|---|---|
| Built from | `b0e6afc354c03296772f5f5aee0761748f482429` |
| Tarball | `agents-can-communicate-0.17.0.tgz`, 721,035 bytes, 422 files |
| sha256 | `4cfd0b0686fb51c2cc3506febe262c38f99b537088efa8db23c2ac8cbdfa12a3` |

The exact archive passed package verification, 25 managed-update checks, an upgrade from published
0.16.1 with real client executables, and six scripted runs with real Pi 1.8.0 and 1.10.0. A send
from the real Codex sandbox was refused, and the same send outside it woke Pi. See
[release evidence](docs/release-evidence/v0.17.0.md). This candidate is not published.

## Unreleased — Pi adapter

- The Pi extension connects the session to ACC over MCP and supports an
  authenticated loopback wake that carries a message ID, not the message body.
  The durable inbox remains available when live delivery is unavailable.
- Existing Pi sessions can enroll on their first Resume or Reload. Identity
  records are published atomically. Once a new launch takes over, the previous
  launch loses access, including after the successor finishes.
- Pi receives pending peer messages at the start of its next turn (#465). It
  refuses `write`, `edit` and `bash` calls that would change a file that another
  session holds with a guarded claim (#466). ACC records why a Pi session closed
  (#467).
- Pi is a supported client. Live delivery was captured with interactive Pi 1.8.0
  sessions and a real model on macOS, and checked on 1.10.0, with Claude Code
  and with Codex (#468).
- When a sandbox blocks a sender from waking Pi, such as a Codex command, ACC reports
  `transport_permission_denied` and how to retry, not an unavailable recipient (#471).
- The Pi skill and the `acc_finish` description tell the model not to close its ACC
  session each time one task ends, because peers then cannot wake it (#472).
- Live delivery to Pi adds no network rule to ACC's Codex profile. The rule opened every
  local service to a sandboxed command and did not let that command wake Pi (#474).
- A new Pi session gets live delivery before its first prompt even when `pi --version` is
  slow, because the extension names the version of the Pi that runs it (#475).
- `acc_claim` accepts `enforcement: "guarded"`, so an MCP participant can also
  ask peers with a write guard to refuse a change.
- On Windows, ACC runs the Git that `PATH` installs. A `git.exe` inside a
  checkout no longer runs in its place.

| Development artifact | Value |
|---|---|
| Built from | `de7a97fda01a158e8c1bea4f36159ca228547467` |
| Tarball | `agents-can-communicate-0.16.1.tgz`, 720,708 bytes, 422 files |
| sha256 | `e63f13074072488e40f78a81620a4986374042b1eef60c4d81dedc6c6809887f` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/pi-native-delivery.md) for the
real-client observations and their limits.

## 0.16.1 — release candidate

This release carries the work merged to main after 0.16.0: #462 and the README link to the
installation walkthrough (#459). It is a fix release. It keeps store contract 8, adds no data
migration, and Codex keeps trusting ACC's hooks across it. See
[Upgrading](docs/UPGRADING.md#from-0160-to-0161).

- **Live delivery into Antigravity works on Windows.** Antigravity runs the relay's start command
  inside a job that ends every process in it when the command returns, so the relay printed its
  ready line and then died. ACC now starts the relay outside that job. The session endpoint
  travels on stdin and a private pipe, never on a command line or in a file (#461, thanks to
  @schmiereck).
- **The relay's start command no longer trusts a reused process id.** On every platform it asks
  the registered relay before it answers "already running". In a shell whose sandbox refuses that
  connection it says that it could not check, and starts nothing.

| Candidate artifact | Value |
|---|---|
| Built from | `841ef85f776b7685801635fdc6cbfc987b7f597d` |
| Tarball | `agents-can-communicate-0.16.1.tgz`, 688,415 bytes, 403 files |
| sha256 | `cbc673c07a3c36e76b4515e7dbb7fa126fff59064f907e392d4ddec04afba5ca` |

The exact archive passed package verification, 25 managed-update checks and an upgrade from
published 0.16.0 with real Claude Code, Codex, Kimi Code and Antigravity executables. A real
Antigravity CLI session on macOS started its relay from the archive, was woken by a question and
answered it. See [release evidence](docs/release-evidence/v0.16.1.md). This candidate is not
published.

## Unreleased — the Antigravity relay on Windows outlives its start command

- On Windows, Antigravity runs the relay's start command inside a job that ends every process
  in it when the command returns, so the relay printed its ready line and then died. ACC now
  starts the relay outside that job. The session endpoint travels on stdin and a private pipe,
  never on a command line or in a file (#461, thanks to @schmiereck).
- Starting the relay asks the registered endpoint before it answers "already running", so a
  reused process id no longer stands in for a relay.

| Development artifact | Value |
|---|---|
| Built from | `aac3152111f4f3ad3d7a4d61b0dcb589678be019` |
| Tarball | `agents-can-communicate-0.16.0.tgz`, 688,216 bytes, 403 files |
| sha256 | `aff792d459248b78f48e86cddc676f7c0b3085b4f9a7786604f63b863a3cf634` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/windows-antigravity-relay-job-2026-12-15.md).

## Unreleased — README installation link

- The GitHub README links to the ACC installation walkthrough on getacc.dev. The link
  identifies visits from the README.

| Development artifact | Value |
|---|---|
| Built from | `2cd27a788e16ce1eb9ef1c391b416189563d1871` |
| Tarball | `agents-can-communicate-0.16.0.tgz`, 681,298 bytes, 401 files |
| sha256 | `542f3d39d91958335525622ed23f2ba9864a652e27d64c4d0e7355cdb7866470` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/readme-install-attribution-2026-11-29.md).

## 0.16.0 — release candidate

This release carries the work merged to main after 0.15.6: #145 and #147. It adds two commands,
keeps store contract 8 and adds no data migration, and Codex keeps trusting ACC's hooks across
it. See [Upgrading](docs/UPGRADING.md#from-0156-to-0160).

- **`acc inbox --wait <seconds>` waits for the next message** recorded for you after the wait
  starts, or until the time passes, and returns the first inbox page with
  `wait: {arrived, waitedMs}`. The `acc` skill's review wait now uses `inbox --wait 60` in place
  of a foreground `sleep` (#147).
- **`acc withdraw --message <id> --reason <text>` withdraws your own question or request.** Each
  recipient that has not answered stops owing an answer and receives the reason as a note in
  the same thread. Older ACC versions that share the store stop showing the message too (#145).

| Candidate artifact | Value |
|---|---|
| Built from | `7642b80f236d307aeec8e4321a5e1229345bac0f` |
| Tarball | `agents-can-communicate-0.16.0.tgz`, 681,217 bytes, 401 files |
| sha256 | `c9570e3123663360fe96093237735f9051039bb3044073d871a3753631e2ff20` |

The exact archive passed package verification, 25 managed-update checks and an upgrade from
published 0.15.6 with real Claude Code, Codex, Kimi Code and Gemini CLI executables. In that
upgrade Codex's hooks plugin kept its files and content hash, and both new commands worked on a
store written by 0.15.6, also with the data home path through a symbolic link. See
[release evidence](docs/release-evidence/v0.16.0.md). This candidate is not published.

## Unreleased — a bounded wait on the inbox

- **`acc inbox --wait <seconds>` waits for the next message.** It returns the first inbox page
  as soon as a message for the caller is recorded after the wait starts, or when the time
  passes, with `wait: {arrived, waitedMs}`. A message that was already pending does not end
  the wait. The wait reads the event log without the store lock and changes no receipt. The
  `acc` skill's review wait now repeats `inbox --wait 60`, where it read the inbox and then ran
  a foreground `sleep 5` (#147).

| Development artifact | Value |
|---|---|
| Built from | `2f4990da1e667c454004ecaa4b7d775d27fe1c6a` |
| Tarball | `agents-can-communicate-0.15.6.tgz`, 680,909 bytes, 401 files |
| sha256 | `6edaa38ca8c577e8c8746df66302f8558a584f1f738ed6c218efef5d9dd2b8d8` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/inbox-wait-2026-11-25.md).
## Unreleased — withdraw a pending question or request

- **`acc withdraw --message <id> --reason <text>` withdraws your own question or request.** Each
  recipient that has not answered stops owing an answer and receives the reason as a note in
  the same thread. Its receipt becomes `acknowledged` with `extensions.withdrawn`, so older ACC
  versions that share the store stop showing the message too. Only the sender may withdraw, and
  only while a recipient still owes an answer (#145).

| Development artifact | Value |
|---|---|
| Built from | `8a042f1b198f7ac7c58444e2b9d92a2f9d802b93` |
| Tarball | `agents-can-communicate-0.15.6.tgz`, 678,668 bytes, 399 files |
| sha256 | `95fa51c4f58fc4eb80ccbb6860bd00a515620c2672111fa51f232036fb5bd420` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/withdraw-pending-2026-11-25.md).

## 0.15.6 — release candidate

This release carries the work merged to main after 0.15.5: #453. It keeps store contract 8 and
adds no data migration, and Codex keeps trusting ACC's hooks across it. See
[Upgrading](docs/UPGRADING.md#from-0155-to-0156).

- **`acc doctor` reports a session whose client exited as offline,** not as a failed handshake
  with advice to check the integration. `acc status --json` lists no delivery binding for an
  offline session, so doctor's adapter line reads "no live channel bound in this workspace"
  where it read "channel unreachable" (#453).

| Candidate artifact | Value |
|---|---|
| Built from | `3059964236723e29953f3f9dc57c2e9be952ba50` |
| Tarball | `agents-can-communicate-0.15.6.tgz`, 676,001 bytes, 398 files |
| sha256 | `4153ef95941c6bc0edc97f948a84484383d9bd90877fc5fd4e0abeae30853973` |

The exact archive passed package verification, 25 managed-update checks and an upgrade from
published 0.15.5 with real Claude Code, Codex, Kimi Code and Gemini CLI executables. In that
upgrade Codex's hooks plugin kept its files and content hash, also with the data home path
through a symbolic link. See [release evidence](docs/release-evidence/v0.15.6.md). This
candidate is not published.

## Unreleased — doctor reports a session whose client exited as offline

- **`acc doctor` no longer reports a session whose client exited as a failed handshake.** A
  client that exits without a session end leaves its ACC session open. Presence calls it
  offline, and the router offers it nothing: its messages wait until it returns. Doctor still
  asked its receiver, then printed "the session handshake failed; check the client's
  integration/channel setup" beside a last attempt that had succeeded. Doctor now names the
  session offline and asks nothing. `acc status --json` lists no delivery binding for an offline
  session, so the adapter line reads "no live channel bound in this workspace" where it read
  "channel unreachable" (#453).

| Development artifact | Value |
|---|---|
| Built from | `b3836f714b4b36562a34094fedd103094a73fdbe` |
| Tarball | `agents-can-communicate-0.15.5.tgz`, 675,812 bytes, 398 files |
| sha256 | `b87795e667e05b43ae87f57532784624ac627dd7be4fc239e7aabf66e356f74e` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/doctor-offline-session-2026-11-25.md).

## 0.15.5 — release candidate

This release carries the work merged to main after 0.15.4: #440, #445, #446 and #449. It keeps
store contract 8 and adds no data migration, and Codex keeps trusting ACC's hooks across it. See
[Upgrading](docs/UPGRADING.md#from-0154-to-0155).

- **Codex live delivery can become ready on Windows.** ACC reads the access control lists of the
  Codex home, the daemon directories and the executables, where it read mode bits that Node
  reports as writable by everyone (#445). It also accepts the daemon path that Codex reports with
  both separators (#449).
- **On Linux, the refusal of a world-writable Codex daemon executable names the file and the
  command that fixes it,** `chmod go-w "<file>"`. Codex 0.165.0 and 0.172.0 install that file
  with mode `0777` (#446).
- **An update no longer makes Codex ask to trust ACC's hooks again when the data home path goes
  through a symbolic link** (#440).
- Package verification names every client-home entry that it did not restore (#442). The
  real-clients CI job now checks Codex live delivery through its daemon on Linux and on Windows,
  as a standard user on Windows (#251).

| Candidate artifact | Value |
|---|---|
| Built from | `703ca1b3c96d05a423a7c74be0a9ebba4721b252` |
| Tarball | `agents-can-communicate-0.15.5.tgz`, 675,516 bytes, 398 files |
| sha256 | `ec0b9ac1e2896920c40bd20f02d313d81d62a344030acff2d36fe4aaaf9821b9` |

The exact archive passed package verification, 25 managed-update checks and an upgrade from
published 0.15.4 with real Claude Code, Codex, Kimi Code and Gemini CLI executables. In that
upgrade Codex's hooks plugin kept its files and content hash, also with the data home path
through a symbolic link. See [release evidence](docs/release-evidence/v0.15.5.md). This
candidate is not published.

## Unreleased — ACC accepts the Codex daemon on Windows when its path mixes separators

- **Codex live delivery can become ready on Windows with the daemon Codex installs itself.**
  Codex 0.165.0 reports its daemon executable as
  `<CODEX_HOME>\packages/app-server-daemon\current\bin\codex.exe`, with both separators. ACC
  compared that text with its own path, written with backslashes only, and refused the running
  daemon with `daemon_identity_unavailable`. On Windows the comparison now reads `/` as `\`, as
  Windows does; a path that names another file is still refused (#449).

| Development artifact | Value |
|---|---|
| Built from | `d5f4ff42a1025203a9c4513190e24273e9b6f438` |
| Tarball | `agents-can-communicate-0.15.4.tgz`, 675,293 bytes, 398 files |
| sha256 | `879f3820898345fa8a418790bddc29df1b9508ec02ea8962e07b80c196441c64` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/windows-daemon-path-2026-11-24.md).

## Unreleased — a world-writable Codex daemon on Linux is refused with its repair

- **`acc install` names the Codex daemon executable that anyone can replace, and the command
  that fixes it.** Codex 0.165.0 and 0.172.0 install the Linux daemon executable with mode
  `0777`, so ACC refuses it with `unsafe_service_executable`. The refusal now names the file and
  its mode, and gives the command to run: `chmod go-w "<file>"`. ACC does not change the vendor's
  file itself (#446).

| Development artifact | Value |
|---|---|
| Built from | `04055c1505129e8b2b2aa1ec38d617d811181378` |
| Tarball | `agents-can-communicate-0.15.4.tgz`, 675,007 bytes, 398 files |
| sha256 | `516a30ecbbad3f28b683e66326ce4510d97574d5637d71a3cc68cdf9381d9360` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/linux-daemon-mode-2026-11-24.md).

## Unreleased — ACC checks Codex service access on Windows by its access lists

- **Codex live delivery can become ready on Windows.** Before ACC trusts the Codex service, it
  checks that no other account can change the Codex home, the daemon directories or the
  executables. On Windows that check read mode bits, which Node reports as writable by everyone,
  so `acc install` refused every Codex home with `unsafe_service_directory`. Windows now reads
  the access control lists, and a refusal on any platform names the path and what made it unsafe
  (#445).

| Development artifact | Value |
|---|---|
| Built from | `07a3cd6d6d9a255575fc8216656ef4ca8ead5242` |
| Tarball | `agents-can-communicate-0.15.4.tgz`, 674,823 bytes, 398 files |
| sha256 | `b4c77491e0389270878a26761d622c3554a7584d2fb169acf807898c76c9ad11` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/windows-acl-codex-service-2026-11-24.md).

## Unreleased — an update keeps Codex hook trust with a linked data home

- **An update no longer makes Codex ask to trust ACC's hooks again when the data home path goes
  through a symbolic link.** Install wrote the data home into Codex's hook shim as configured,
  and an update wrote the resolved path. The hooks plugin then changed, and Codex marked every ACC
  hook as modified. The update now keeps the configured data home while it leads to the same
  directory (#440).

| Development artifact | Value |
|---|---|
| Built from | `09d03fffa3cd120cefd4a2974884d793a2dd607c` |
| Tarball | `agents-can-communicate-0.15.4.tgz`, 671,552 bytes, 397 files |
| sha256 | `1632423ae99a82267f78577ba46ee9565847639af160778abeb09385132730af` |

The exact archive passed package verification, and an update onto it under `/tmp` kept Codex's
hooks plugin and its content hash. See
[development evidence](docs/release-evidence/refresh-data-home-link-2026-11-24.md).

## 0.15.4 — release candidate

This release carries the work merged to main after 0.15.3: #418, #211, #200, #149, #146, #150,
#143, #135 and #132, with #325 in the tests. It keeps store contract 8 and adds no data
migration, and Codex keeps trusting ACC's hooks across it. See
[Upgrading](docs/UPGRADING.md#from-0153-to-0154).

- **A message for a busy Codex session joins its running turn.** The model reads it at its next
  request in that turn, where it waited for the turn to end before. Without a running turn the
  message is queued as before (#132).
- **Kimi Code and Gemini CLI load the `acc` skill only when a model needs it.** With no peer, a
  session starts about 4,700 tokens lighter on Kimi Code and 4,900 on Gemini CLI. The token cost
  of every text ACC injects is published in `docs/CONFIGURATION.md` (#135).
- **A peer body cannot imitate a second message.** Codex and Antigravity live pushes put the body
  in an `acc-peer-body` block (#143). Unicode line breaks in a peer subject stay escaped on every
  one-line header (#200).
- **A claim refusal names the holder, its lease and the next action** (#146).
- **`acc-mcp` lists its tools outside a workspace**, and a tool call there says `no workspace:`
  (#149).
- **The sender no longer sees `recipient_unavailable` for a peer that a live push reached**
  (#211).
- **`acc update` and `acc doctor` name the session behind an update blocker without a client
  process** (#418).
- **The cost of one ACC start is measured and published** in `docs/ARCHITECTURE.md` (#150).

| Candidate artifact | Value |
|---|---|
| Built from | `f05c6b51b90fafe527f0704d8dc5ada1965187be` |
| Tarball | `agents-can-communicate-0.15.4.tgz`, 671,223 bytes, 397 files |
| sha256 | `673e05f6d09fcce55fefee3fd7b878dcf9351a1e3fc192052604fac83b6d9531` |

The exact archive passed package verification, 25 managed-update checks and an upgrade from
published 0.15.3 with real Claude Code, Codex, Kimi Code and Gemini CLI executables. In that
upgrade Codex's hooks plugin kept its files and content hash, Kimi Code's plugin stopped
preloading the skill, and Gemini CLI's extension moved to the short `ACC.md`. See
[release evidence](docs/release-evidence/v0.15.4.md). This candidate is not published.

## Unreleased — a busy Codex session reads a peer message inside its running turn

- **A message for a Codex session that is running a turn joins that turn.** Previously the
  daemon queued the message until the turn ended, which could be minutes. Now ACC reads the
  newest turn of the thread and adds the message to it with `turn/steer`. The model reads the
  message at its next request in that turn. On Codex 0.171.0 a question sent 7 s into a turn
  was answered 6 s later, while the turn ran on for another minute. The message is queued as
  before in three cases: no turn is running, the turn ends before the steer, or the daemon
  cannot list turns. Certification records the busy behaviour as `presented_in_running_turn`
  for 0.171.0.

| Development artifact | Value |
|---|---|
| Built from | `ff34f9481bb2a56da4a88c7001ad3d2335b6a58f` |
| Tarball | `agents-can-communicate-0.15.3.tgz`, 671,024 bytes, 397 files |
| sha256 | `e2f8e065c07b596336f5789b5623f399b881630bc935727e5e9deffac8428703` |

The exact archive passed package verification. Its Codex code is the captured archive's; it
also carries the main branch's token-cost change (#135), documentation, certification and fixtures. See
[development evidence](docs/release-evidence/codex-turn-steer-2026-11-23.md).

## Unreleased — what ACC's injected context costs in tokens

- **The token cost of every text ACC injects is measured and published.**
  `docs/CONFIGURATION.md` lists each text next to the byte budget, in the tokens of Claude
  Code, Codex, Gemini CLI and Kimi Code: the owner header, a turn with peers, a turn with three
  messages, the reminder after them, the skill listing and the skill. With no peer, ACC adds
  195 to 499 tokens to a session's first request. Run the measurement again with
  `node scripts/measure/context-tokens.mjs`. `node scripts/measure/skill-tasks.mjs` checks the
  skill wording with a small and a large model.
- **Kimi Code and Gemini CLI load the `acc` skill only when a model needs it.** Both used to
  load the whole skill into every session, about 4,700 and 4,900 tokens even with no peer. Kimi
  now only lists it. Gemini CLI gets a short `ACC.md` pointer instead. Small and large models
  still replied, read, claimed and handed work over.

| Development artifact | Value |
|---|---|
| Built from | `6f8c5f42c719d0f8ebbacd4d666bb7ca5f382381` |
| Tarball | `agents-can-communicate-0.15.3.tgz`, 668,095 bytes, 395 files |
| sha256 | `ae9e1d3d1c4c870254c92b340eafd3f3a0b8fcf3543cacb8d6f058025d738016` |

The exact archive passed package verification. Only `docs/CONFIGURATION.md` differs from the
archive that was measured. See [development evidence](docs/release-evidence/context-tokens-2026-11-23.md).

## Unreleased — a peer body cannot imitate a second message

- **Codex and Antigravity live pushes put the peer body in a block only ACC closes.** A push
  showed the body as raw text between ACC's header and its closing line. A body that wrote an
  imitation header, such as `ACC peer message ... from ada`, read as a second message from
  another sender. The body is now in an `acc-peer-body` code block, with the escaping the
  next-turn hook block already used: every ``` in peer text is quoted. `docs/SECURITY_MODEL.md`
  states the framing guarantee for each delivery path.

| Development artifact | Value |
|---|---|
| Built from | `0136efbf016b6853933184ad1bf89e83a8068862` |
| Tarball | `agents-can-communicate-0.15.3.tgz`, 666,961 bytes, 394 files |
| sha256 | `b4e24156bf0aed634261bccd8a0de3d76b0691970799462e1edd20b210fda488` |

The exact archive passed package verification, and its renderers kept a forged body inside its
block. See [development evidence](docs/release-evidence/peer-body-fence-2026-11-23.md).

## Unreleased — what one ACC start costs

- **The cost of one ACC start is measured and published.** Every hook and every `acc inbox`
  poll starts a new Node process. `docs/ARCHITECTURE.md` now gives the wall time and CPU time of
  each hook path and of `inbox`, next to the hook runner's 5-second budget. On an Apple silicon
  Mac, the slowest path, session start, took 306 ms at p95, 6% of the budget. A checkout can
  repeat the measurement with `node scripts/measure/cold-start.mjs`.

| Development artifact | Value |
|---|---|
| Built from | `6ba2cb5f48285da0e9f5477a0a7156dc9ef5638b` |
| Tarball | `agents-can-communicate-0.15.3.tgz`, 665,808 bytes, 393 files |
| sha256 | `81701faee1eb71f1bbca7ca875c25ce49a9f7c2b8fe6c07fd16d731e3a262ef5` |

The exact archive passed package verification. Only `docs/ARCHITECTURE.md` differs from the
archive that was measured. See [development evidence](docs/release-evidence/cold-start-2026-11-23.md).

## Unreleased — a claim conflict tells the model what to do next

- **A claim refusal is one sentence a model can act on.** It used to say only "the resource is
  already claimed" and leave the rest to the error details. It now names the holder and its
  session, the claim it holds when that is wider than the request, when the lease ends, and one
  next action. When the holder's session is offline, the action is to ask the user about a force
  release. A batch conflict gives the same sentence for each blocked resource. The error details
  add `ownerParticipantId`. The CLI documentation now states that claims accept any scheme, such
  as `port:` or `tool:`, and how overlap is decided.

| Development artifact | Value |
|---|---|
| Built from | `ed54577bd832ae828aa4e7a61f18b9d46e3ef349` |
| Tarball | `agents-can-communicate-0.15.3.tgz`, 665,113 bytes, 393 files |
| sha256 | `a69f45f5089fa7089491082d82bf7c1290ac450a5ebb9c28785dabf5f59e935b` |

The exact archive passed package verification and an installed CLI run with a single and a
batch conflict. See [development evidence](docs/release-evidence/claim-refusal-text-2026-11-23.md).

## Unreleased — the MCP server lists its tools outside a workspace

- **`acc-mcp` answers a client that starts it outside a workspace.** MCP directories and some
  hosts start a server from the home directory and only list its tools. ACC keeps its state
  there, so the home directory cannot be a workspace, and `acc-mcp` ended before `initialize`
  with a stack trace. It now answers `initialize`, `tools/list` and `resources/list`. A tool
  call or a resource read says `no workspace:` and the reason. Set `ACC_MCP_WORKSPACE` to the
  project to use the tools.

| Development artifact | Value |
|---|---|
| Built from | `5dcc4d70afbfa783a634faf90414721b316e35b9` |
| Tarball | `agents-can-communicate-0.15.3.tgz`, 664,278 bytes, 393 files |
| sha256 | `f9671e48cc5b015dad51c716fb4e4bff36f77afdfac9a14a7dd4a2839b86bbc0` |

The exact archive passed package verification and an installed `acc-mcp` run from a home
directory that holds ACC's state. See
[development evidence](docs/release-evidence/mcp-outside-workspace-2026-11-23.md).

## Unreleased — line breaks in a peer subject stay escaped

- **A peer cannot end a header line early with a Unicode line break.** The protocol refuses
  control characters in a subject, but it accepts NEL (U+0085), LINE SEPARATOR (U+2028) and
  PARAGRAPH SEPARATOR (U+2029). The next-turn block, Codex live delivery and Antigravity live
  delivery wrote them raw on the subject line. A reader that breaks a line there would take the
  rest of the subject for ACC's own `sender:` or `obligation:` label. Every one-line header now
  shows these characters as visible escapes, like CR and LF before. In a body, a line that
  starts with `subject:` or `body:` after NEL is now quoted too, as after the other breaks.

| Development artifact | Value |
|---|---|
| Built from | `656efb1ca847b7a4135ff87c9c0d465f0aafb9a8` |
| Tarball | `agents-can-communicate-0.15.3.tgz`, 663,865 bytes, 393 files |
| sha256 | `01c2690eb747f7a9151ace8b018365aa042fe882aa8f5b7446db23d4e57e9bf1` |

The exact archive passed package verification and an installed Claude Code hook run with all
three characters in a subject and a body. See
[development evidence](docs/release-evidence/one-line-header-separators-2026-11-23.md).

## Unreleased — a peer that a live push reached is not unavailable

- **The sender no longer sees `recipient_unavailable` for a peer that a live push reached.** The
  item counted every recipient without an online session, and online needs a recent heartbeat.
  An idle session sends none until a live push wakes a turn, or until a person approves the wake,
  so the sender was told to contact a peer that already had the message. A live offer now
  records the session it reached, and the recipient counts as reachable while that session has
  not ended. A queued message, an offer through the next turn, an offer to a session that has
  ended, and an offer recorded before this change still report the recipient as unavailable.

| Development artifact | Value |
|---|---|
| Built from | `c4550e350dece3c039fa553b2acccb6f4a2ce9e6` |
| Tarball | `agents-can-communicate-0.15.3.tgz`, 663,205 bytes, 392 files |
| sha256 | `09bd7cbca98463bae2d557adb9ab54cc3e234bc60de4eaec99975cda71b2f328` |

The exact archive passed package verification, and its packed core gave the attention above. See
[development evidence](docs/release-evidence/attention-live-offer-2026-11-23.md).

## Unreleased — an update blocker without a client process names its session

- **`acc update` and `acc doctor` name the session behind a pid-less update blocker.** A native
  binding that records no client process was reported only as "unidentified process (native;
  1 native binding; store contract 7; unknown client pid)". The report now names its session,
  participant, client and workspace, its last heartbeat, and when it stops blocking: 30 minutes
  after that heartbeat, or when the process its session records exits. It says how to release
  the session sooner. Past ten blockers, it says that `acc update --json` lists every one. Owner
  tokens stay out of the report.

| Development artifact | Value |
|---|---|
| Built from | `df5edbed7adc4a1f456c2fe751d97cc48544519c` |
| Tarball | `agents-can-communicate-0.15.3.tgz`, 662,767 bytes, 392 files |
| sha256 | `291ab63c54c1d4b4ab8bbbba73c8c41295fe5babe8c19264ec39c8bbb4648da0` |

The exact archive passed package verification and an installed update that such a binding
blocked. See [development evidence](docs/release-evidence/update-blocker-session-2026-11-23.md).

## 0.15.3 — release candidate

This release carries the work merged to main after 0.15.2, from #428. It keeps store contract 8
and adds no data migration, and Codex keeps trusting ACC's hooks across it. See
[Upgrading](docs/UPGRADING.md#from-0152-to-0153).

- **`acc doctor` stops asking to review Codex hooks that Codex already runs.** Doctor asked for
  the review on every run, also when Codex ran every ACC hook. It now asks the running Codex
  service, after the same process and socket checks that chat discovery uses, which of ACC's
  hooks it would run. It reports them enabled and trusted, or names each hook Codex would not
  run and keeps the review for those. Without the service's answer, readiness stays unverified
  as before. Doctor still reads no trust record and starts no service.

| Candidate artifact | Value |
|---|---|
| Built from | `8ee41cd71615881b4ac72ed5ec0e342cb727c83b` |
| Tarball | `agents-can-communicate-0.15.3.tgz`, 661,655 bytes, 392 files |
| sha256 | `7e582bc6350e104a750cf58d783eaaa8142639fff0639947afd4e49ebb568fc6` |

The exact archive passed package verification, 25 managed-update checks and an upgrade from
published 0.15.2 with real Claude Code and Codex executables. In that upgrade the hooks plugin
kept its files and content hash. Its Codex detection, run read-only against the maintainer's
Codex 0.171.0 service, reported all five ACC hooks enabled and trusted. See
[release evidence](docs/release-evidence/v0.15.3.md). This candidate is not published.

## Unreleased — doctor asks Codex whether ACC's hooks run

- **`acc doctor` stops asking to review Codex hooks that Codex already runs.** It asked for a
  review on every run while ACC's hooks plugin was cached, also when Codex ran every ACC hook.
  Doctor now asks the running Codex service, after the same process and socket checks that
  chat discovery uses, which of ACC's hooks it would run. It reports them enabled and trusted,
  or names each hook Codex would not run (`not listed`, `disabled`, `untrusted` or `modified`)
  and keeps the review for those. Without the service's answer, readiness stays unverified as
  before. Doctor still reads no trust record and starts no service.

| Development artifact | Value |
|---|---|
| Built from | `7378ddb5830d8e7a55d9c7faeab1cf933cb1d862` |
| Tarball | `agents-can-communicate-0.15.2.tgz`, 661,533 bytes, 392 files |
| sha256 | `8ab958604689f17f9bcfed90e548537954416054cd1b7485fb9129f3189bcad6` |

The exact archive passed package verification and an installed doctor run against a real
Codex 0.171.0 service. See
[development evidence](docs/release-evidence/doctor-codex-hook-trust-2026-11-22.md).

## 0.15.2 — release candidate

This release carries the work merged to main after 0.15.1, from #425. It keeps store contract 8
and adds no data migration, and Codex keeps trusting ACC's hooks across it. See
[Upgrading](docs/UPGRADING.md#from-0151-to-0152).

- **A failed background update names its cause.** The update worker runs without a terminal, and
  when one of its passes failed, `acc doctor` showed only "Automatic update could not finish ...
  Run acc update for details". Nothing kept the details. The notice now names the cause, for
  example `fetch failed (ECONNREFUSED)`.
- **The notice clears once a later check succeeds.** It used to stay after a check had found the
  release current. It now clears once the registry answers a due check or `acc update`,
  including the notice that 0.15.1 and older wrote. A check that fails keeps it. `acc update
  --check` stays read-only.

| Candidate artifact | Value |
|---|---|
| Built from | `ad4df1ae70216a8c2a417377c6945c118c204816` |
| Tarball | `agents-can-communicate-0.15.2.tgz`, 659,952 bytes, 392 files |
| sha256 | `9e3957955fe174cb8e4704b3450f79603c78332461654295fe56c88c0de4633f` |

The exact archive passed package verification, 25 managed-update checks and an upgrade from
published 0.15.1 with real Claude Code and Codex executables. In that upgrade the hooks plugin
kept its files and content hash, and the new worker named a failure's cause and cleared it after
an answered check. See [release evidence](docs/release-evidence/v0.15.2.md). This candidate is
not published.

## Unreleased — a failed background update says why, and clears itself

- **A failed background update names its cause.** The detached update worker has no terminal,
  so a pass that failed left only "Automatic update could not finish ... Run acc update for
  details", and nothing kept the details. The notice now names the cause on one line, for
  example `fetch failed (ECONNREFUSED)`.
- **The notice clears once a later check succeeds.** It used to stay after a check had found
  the release current. It now clears once the registry answers a due check, including the notice
  that 0.15.1 and older wrote. A check that fails keeps it, and a background pass that fails
  again records its own cause.

| Development artifact | Value |
|---|---|
| Built from | `659859e6321130a540a5acb8586b2fff528cca20` |
| Tarball | `agents-can-communicate-0.15.1.tgz`, 659,737 bytes, 392 files |
| sha256 | `4b5c2c278c5c754aeda07a470ab290ca02741bd32fb0393a29e91c6dd0622db0` |

The exact archive passed package verification and an installed run of the update worker. See
[development evidence](docs/release-evidence/worker-failure-notice-2026-11-22.md).

## 0.15.1 — release candidate

This release carries the work merged to main after 0.15.0, from #423. It keeps store contract 8
and adds no data migration. See [Upgrading](docs/UPGRADING.md#from-0150-to-0151).

- **Codex keeps trusting ACC's hooks across updates.** The hooks move to a plugin of their own,
  `agents-can-communicate-hooks`, whose version changes only when its files do. Until now every
  ACC release changed the plugin Codex trusted, and Codex ran none of ACC's hooks after an
  update until a person trusted them again. This update itself asks once more, because the
  hooks appear under the new plugin, and a Codex session open during it runs no ACC hooks
  until it restarts.
- **The update manager's lock tells two lock directories apart on Windows.** NTFS file ids
  often pass 2^53 and lost precision, so an update could refuse with "invalid manager lock
  owner". The lock now reads the full id.

| Candidate artifact | Value |
|---|---|
| Built from | `e10de78870089cd81450762e191c3f3b492c4718` |
| Tarball | `agents-can-communicate-0.15.1.tgz`, 659,296 bytes, 392 files |
| sha256 | `860c533671061909a8f48a094a055a5f0b297ffe16957531899252373d8104d2` |

The exact archive passed package verification, 25 managed-update checks and an upgrade from
published 0.15.0 with real Claude Code and Codex executables, in which the hooks moved to their
own plugin and a later update left that plugin's files and hash unchanged. See
[release evidence](docs/release-evidence/v0.15.1.md). This candidate is not published.

## Unreleased — Codex keeps trusting ACC's hooks across updates

- **An ACC update no longer switches off ACC's hooks in Codex.** Codex trusts a plugin's hooks
  against a hash of the whole plugin, and every ACC release changed that hash: it stamped its
  version into the plugin, and the skill's text lived there too. After each update Codex ran
  none of ACC's hooks until a person trusted them again. The hooks now live in a plugin of their
  own, `agents-can-communicate-hooks`, whose version moves only when its files do. An update
  that leaves the hooks alone leaves the copy Codex trusted byte for byte, and a Codex session
  open during the update keeps running ACC's hooks. The skill stays in
  `agents-can-communicate`, under the same name.
- Updating from 0.15.x or earlier asks once more, because the hooks appear under the new
  plugin. A Codex session open during that update runs no ACC hooks until it restarts.
- **The update manager's lock tells two lock directories apart on Windows.** It compared them
  by file id read as a double, and NTFS ids often pass 2^53, so a successor's lock could look
  like the one being read and the update refused with "invalid manager lock owner". It now
  reads the full 64-bit id.

| Development artifact | Value |
|---|---|
| Built from | `bd5f2872de030147c0af694439b371b4d4b8905e` |
| Tarball | `agents-can-communicate-0.15.0.tgz`, 658,977 bytes, 392 files |
| sha256 | `9b3cb22b0e2eeff4ed3b66d4d0b13893529bd29b55c7e5cb0ea27be1923876ed` |

The exact archive passed package verification. A real Codex CLI 0.167.1 run passed on the
archive built from `9aa2ceb5`, which differs only in the lock change. See
[development evidence](docs/release-evidence/codex-hooks-own-plugin-2026-11-11.md).

## 0.15.0 — release candidate

This release carries the work merged to main after 0.14.1, from #421. It keeps store contract 8
and adds no data migration. See [Upgrading](docs/UPGRADING.md#from-014x-to-0150).

- **Live delivery is on by default.** `acc install` with no `--delivery` gives every client that
  can receive live delivery the `actionable` policy and asks nothing, Kimi included. `acc update`
  and the automatic update do the same where ACC itself left delivery off. An off that a person
  chose stays. A request or question can now wake an idle session and spend tokens, and the
  install says so. `acc install --delivery off` turns it off.
- **Antigravity's relay tells a sandboxed sender what to do.** A sender whose sandbox refuses the
  relay socket gets `transport_permission_denied` and the instruction to retry through approved
  execution, as for Claude Code, Codex and Kimi.

| Candidate artifact | Value |
|---|---|
| Built from | `a8c492509457741787d5afe0b8bd42dd3154d99b` |
| Tarball | `agents-can-communicate-0.15.0.tgz`, 656,464 bytes, 390 files |
| sha256 | `0364857eab90a1edd8aa2b63b1f384f01265e12864d3a7db3f786d254524d903` |

The exact archive passed package verification, 25 managed-update checks and upgrades from
published 0.14.1 with real client executables, in which delivery came on where ACC had left it off
and a person's off stayed. See [release evidence](docs/release-evidence/v0.15.0.md). This candidate
is not published.

## Unreleased — live delivery is on by default

- `acc install` with no `--delivery` gives every client that can receive live delivery the
  `actionable` policy and asks nothing. Kimi is included, so a sandboxed Codex sender gets the
  exact `127.0.0.1` network rule when Kimi's live delivery is on. The install says which clients
  it turned on, that a request or question can spend tokens, and how to turn it off.
- `acc update` and the automatic update do the same where ACC itself left delivery off. An off
  that a person chose, with `--delivery off` or by answering the old question, stays.
- The default also completes setup as an explicit `--delivery actionable` does: local grants, a
  missing Codex service, and the official Codex download where required. A service the default
  cannot start is reported and leaves the install successful, with the fallback in place.
- A sender whose sandbox refuses Antigravity's relay socket now gets
  `transport_permission_denied` and the instruction to retry through approved execution, as for
  Claude Code, Codex and Kimi. It used to get `transport_error`, with no way to deliver the wake.

| Development artifact | Value |
|---|---|
| Built from | `66ec99a79920b277c14943d380306ca72812770c` |
| Tarball | `agents-can-communicate-0.14.1.tgz`, 656,097 bytes, 390 files |
| sha256 | `bc40bb7be6f560fe8f19cadd3588aca8377dc585fd244ef52405d38d75ba023f` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/delivery-on-by-default-2026-11-09.md).
This is not a published release. The version remains `0.14.1`.
Earlier candidate and release records retain their original provenance.

## 0.14.1 — release candidate

This release carries the work merged to main after 0.14.0, from #419. It keeps store contract 8
and adds no data migration. See [Upgrading](docs/UPGRADING.md#from-0140-to-0141).

- **A held note explains itself.** A `note` held by the `actionable` policy tells the sender that
  it arrives on the recipient's next turn and that a question or request wakes an idle session.
  Its JSON outcome keeps `errorCode: "delivery_disabled"` and adds `"waitsForNextTurn": true`.
- **A slow Codex refresh keeps its offer.** Refreshing the expired lease of an idle Codex session
  has the same five-second bound as an offer. A refresh that still times out records a failed
  offer as `transport_error`.

| Candidate artifact | Value |
|---|---|
| Built from | `acb77793f7a0164e0da3097d6acfd8bcbdb7ef1a` |
| Tarball | `agents-can-communicate-0.14.1.tgz`, 655,500 bytes, 390 files |
| sha256 | `d1c569b79df46e12ff86e586f275d11908b6d64c8335c5872358a3e70138d7c9` |

The exact archive passed package verification, 25 managed-update checks and an upgrade from
published 0.14.0 in which a question crossed the update and the store stayed on contract 8. See
[release evidence](docs/release-evidence/v0.14.1.md). This candidate is not published.

## Unreleased — a held note explains itself, and a slow Codex refresh no longer drops an offer

- A `note` held by the `actionable` policy now tells the sender that it arrives on the recipient's
  next turn and that a question or request wakes an idle session. Its JSON outcome keeps
  `errorCode: "delivery_disabled"` and adds `"waitsForNextTurn": true`. The ACC skill says the same.
- Refreshing the expired lease of an idle Codex session has the same five-second bound as an
  offer, up from 750 ms. A refresh that still times out records a failed offer as
  `transport_error`, where it used to report `recipient_unavailable` and leave no event.

| Development artifact | Value |
|---|---|
| Built from | `2c18c44a9edac39b2faed376e4423e62221c1bb2` |
| Tarball | `agents-can-communicate-0.14.0.tgz`, 655,344 bytes, 390 files |
| sha256 | `f27028308743ee0f25e1e06c69c2fa4754ec5c00e7beedd438fd052ba14c5637` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/live-offer-diagnostics-2026-11-09.md).
This is not a published release. The version remains `0.14.0`.
Earlier candidate and release records retain their original provenance.

## Unreleased — website changelog step in the release procedure

- The release procedure ends with a step that adds the release to the changelog at getacc.dev,
  after the tag and the GitHub release, written for users from the release notes and the
  repository at the tag.

| Development artifact | Value |
|---|---|
| Built from | `ab8a25a715abc99ddbd0e5838237ca0bcbddd963` |
| Tarball | `agents-can-communicate-0.14.0.tgz`, 654,965 bytes, 390 files |
| sha256 | `f5a54bc2e43761b230b3c517215b66afcf6663085b7c6fd6e1750185104cc097` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/website-changelog-step-2026-11-02.md).
This is not a published release. The version remains `0.14.0`.
Earlier candidate and release records retain their original provenance.

## 0.14.0 — release candidate

This release carries the work merged to main after 0.13.0, from #400, and one update fix found
while preparing it. Each has its own `Unreleased` section below.

- **Kimi Code live delivery (#390).** With `acc install --adapter kimi --delivery actionable`
  (or `all`), a busy Kimi Code 2.4.0 turn continues once for a new peer message through its
  `Stop` outcome. A Kimi Web 2.4.0 session that already runs a loopback server in `yolo` mode is
  woken for a new message. Both carry only ACC's notice and the message ids; the body reaches the
  model in the next turn's context. Ordinary idle TUI sessions stay next-turn only. An earlier
  `acc install --delivery actionable|all` for every client was recorded for Kimi too, so the
  update turns Kimi's live delivery on for those installs. See
  [Upgrading](docs/UPGRADING.md#from-013x-to-0140).
- **Codex sender permissions.** A sandboxed Codex sender gets the exact `127.0.0.1` rule only
  while Kimi's live delivery is on, including in the update that first turns it on, and loses it
  in the same command when that delivery is turned off or Kimi is uninstalled.
- **Windows.** A client's status-line badge returns to active after a failed offer even while a
  reader holds the previous observation open.

| Candidate artifact | Value |
|---|---|
| Built from | `d35ffe3be16ce1f0b8606c50584b9449ba00ea40` |
| Tarball | `agents-can-communicate-0.14.0.tgz`, 654,879 bytes, 390 files |
| sha256 | `605a8727d15270b7a0f04291e9c4cc07885181a801dfa58f999a10129247e18a` |

The exact archive passed package verification and two upgrades from published 0.13.0. In the
first, a question crossed the update and the store stayed on contract 8. In the second, Kimi was
recorded as `actionable`; the update activated Kimi Web and wrote the Codex `127.0.0.1` rule in
the same refresh. On the same archive, the real Kimi Code 2.4.1 cases passed, and source packed
from commit A passed 25 managed-update checks and two real-client model-stub checks with Claude
Code 2.1.316 and Codex 0.166.0. See [release evidence](docs/release-evidence/v0.14.0.md). This
candidate is not published.

## Unreleased — Kimi live delivery that an update turns on

- An update can turn on a client's live delivery for the first time: ACC 0.13.0 recorded an
  explicit `acc install --delivery actionable|all` for Kimi even though it could not deliver to
  Kimi live, and 0.14.0 activates Kimi Web from that record. The managed refresh wrote Codex's
  sender permissions from the records as they were before the update, so it removed the
  `127.0.0.1` rule while Kimi Web came on. Codex then could not reach Kimi Web until the next
  install or update. The refresh now plans the senders again for the policies it leaves
  behind, as `acc install` already did.

## Unreleased — Kimi Stop continuation and Web delivery evidence

- Kimi 2.4.0 continues a busy turn once through the existing Stop outcome, only with an
  explicit `actionable` or `all` recipient policy. Kimi gives the reason `system_trigger`
  standing, so it carries only ACC's fixed notice, the message ids and the commands that read
  and answer them; the body reaches the model through ordinary next-turn context, framed as
  untrusted data. Ordinary idle TUI remains next-turn only.
- Kimi Web 2.4.0 certifies wake-only `livePush` through installed hooks on an existing
  loopback server in `yolo`. Exact packed-client evidence covers idle, busy queue, reply,
  duplicate suppression, restart/rebind and exact binding, plus token rotation, foreign-lock
  and cold-reaper refusal. Each offer re-reads the session's permission mode after the warm
  check, so a session switched from `yolo` to manual or auto after binding gets no wake. A
  repeated offer reports the first submit's outcome; one that arrives while the first is still
  deciding is refused as busy, and one after an unanswered submit is refused rather than
  reported as a queued wake, so the message stays queued. `replyRoute` stays false; ordinary idle
  TUI remains next-turn only.
- Codex sender permissions grant the exact `127.0.0.1` literal only while Kimi's live delivery
  is activated as `actionable` or `all`. A Codex domain rule cannot name a port, so the grant
  opens every local service to the sandbox; with Kimi off, absent, skipped by the install or
  below the Web floor, the profile keeps its socket-only shape. Turning Kimi's live delivery on
  or off, or uninstalling Kimi, rewrites only ACC's permission units in an installed Codex
  profile in the same command; Codex is not reinstalled and no service is set up. A grant left
  by anything else is reported by doctor and removed by the next install or update. Codex
  install and detect now receive the composed declaration at all; before this, a real install
  never wrote the grant.
- On Windows, a client's status-line badge returned to active after a failed offer only if no
  reader held the previous observation open; Windows refuses to replace an open file, and the
  update was dropped. The observation writer now waits for the reader's handle to close, within
  its existing budget.

| Development artifact | Value |
|---|---|
| Built from | `fac30443a029239b78389904e4ac7be68a542113` |
| Tarball | `agents-can-communicate-0.13.0.tgz`, 654,201 bytes, 390 files |
| sha256 | `d49eaeed3257b70cd137adf4f145799380248c899d20a16187a7b0f79cb28602` |

The exact archive passed package verification and the real Kimi Code 2.4.1 cases in the
[review evidence](docs/release-evidence/kimi-delivery-review-2026-11-01.md), including a
session switched out of `yolo` after binding and a body-free Stop continuation. Earlier Kimi
Web 2.4.0 scenarios are in
[Kimi delivery evidence](packages/adapter-kimi/fixtures/delivery/kimi-web-2.4.0.json).
This is not a published release; the package version remains `0.13.0`.

## 0.13.0 — release candidate

This release carries the work merged to main after 0.12.2. Each item has its own
`Unreleased` section below.

- **Store contract 8.** An inbox read no longer reads the workspace's backlog (#306). The
  update waits until no client session runs older ACC, then moves every workspace's store to
  contract 8 by itself. ACC 0.12.x and older refuse a contract-8
  store. See [Upgrading](docs/UPGRADING.md#from-012x-to-0130).
- **Faster reads.** A read-only transaction no longer lists the event log (#307), and
  attention reads each receipt once (#305).
- **Updates.** ACC commands keep working while an update deletes an old runtime generation
  (#406). Process start times stay unambiguous during the repeated daylight-saving hour (#402).
- **Clients.**
  - Install, doctor and uninstall follow `CLAUDE_CONFIG_DIR`, `GEMINI_CLI_HOME` and
    `KIMI_CODE_HOME` (#148).
  - Kimi Code accepts ACC's plugin record (#409).
  - Codex guidance starts ACC commands with default permissions.
  - Troubleshooting names the supported path when ChatGPT Work Mode denies ACC's state (#316).
- **Project.** `CONTRIBUTING.md` and a pull request template (#175), and author attribution in
  the README.

| Candidate artifact | Value |
|---|---|
| Built from | `57197f1c513b392034ae67c4a787f3f238f6f975` |
| Tarball | `agents-can-communicate-0.13.0.tgz`, 633,651 bytes, 381 files |
| sha256 | `195d41811ea5a868a8e1aae6ae533e6f9310da045bdfd7a5e272708c912f02d6` |

The exact archive passed package verification. It also passed an upgrade from published
0.12.2, in which a contract-7 question crossed the update and its store moved to contract 8.
On a copy of the maintainer's data home, all 73 workspace stores migrated with unchanged
message bytes. Source packed from commit A passed 25 managed-update checks and two real-client
model-stub checks with Claude Code 2.1.316 and Codex 0.166.0. See
[release evidence](docs/release-evidence/v0.13.0.md). This candidate is not published.

## Unreleased — clients with a relocated configuration

- `acc install`, `acc doctor` and `acc uninstall` use `CLAUDE_CONFIG_DIR`,
  `GEMINI_CLI_HOME` and `KIMI_CODE_HOME` when they hold an absolute path, as the
  clients themselves do. Before, ACC wrote these integrations under the default
  directory, where a relocated client never reads them. `CODEX_HOME` and `GROK_HOME`
  were already honoured. None of the supported clients reads `XDG_CONFIG_HOME` for its
  configuration. Doctor reports each client's `configHome` and names a relocated
  client's directory and variable. Uninstall removes the directories ACC created in a
  relocated client directory, and doctor says when the variable changed after an
  install (#148).

| Development artifact | Value |
|---|---|
| Built from | `b554a77499ee65eca6250be68981444c2848800d` |
| Tarball | `agents-can-communicate-0.12.2.tgz`, 633,399 bytes, 381 files |
| sha256 | `6ff0adcc7d282305e5472bef4bbad7c24e91592d5f9b57912a6fbec82c54ff01` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/client-config-relocation-2026-11-01.md).
This is not a published release. The version remains `0.12.2`.
Earlier candidate and release records retain their original provenance.

## Unreleased — ChatGPT Work Mode guidance

- Troubleshooting names a terminal session as the supported path for ChatGPT Work
  Mode. A Work Mode chat gets ACC's `state_access_denied` answer, and its approval
  policy rejected the request to run outside the sandbox (#316).

| Development artifact | Value |
|---|---|
| Built from | `c8da801915fc80154854ccc239f7677cedd77206` |
| Tarball | `agents-can-communicate-0.12.2.tgz`, 631,478 bytes, 381 files |
| sha256 | `593b7dc0f160d7dc4011d244f2c6e706e41153a2dce6238786cd2097656877c7` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/work-mode-guidance-2026-11-01.md).
This is not a published release. The version remains `0.12.2`.
Earlier candidate and release records retain their original provenance.

## Unreleased — contributing guidance

- `CONTRIBUTING.md` says how to propose a fix or an adapter, what an adapter pull
  request carries, and what is merged. Contributions are accepted under MIT with no
  separate sign-off. The README and docs index link it, and the README no longer
  calls the project noncommercial (#175).

| Development artifact | Value |
|---|---|
| Built from | `c4ee4c159c25db8a8aaf927aa8ea9352f7f7a07a` |
| Tarball | `agents-can-communicate-0.12.2.tgz`, 631,384 bytes, 381 files |
| sha256 | `b26b3f0de88c7b1ba98536ba39746619cb040d137d65a832d161c85443f48399` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/contributing-2026-11-01.md).
This is not a published release. The version remains `0.12.2`.
Earlier candidate and release records retain their original provenance.

## Unreleased — Kimi Code plugin installs

- ACC registers its Kimi Code plugin with the source value `local-path`. Before, it wrote
  `local`, which Kimi Code 2.4.1 rejects. Then `/plugins install` failed for every plugin
  with "output validation failed for pluginService.listPlugins". Reinstalling ACC repairs
  an existing record (#409).

| Development artifact | Value |
|---|---|
| Built from | `56e3592c91984b776fae335882f64c88712765f2` |
| Tarball | `agents-can-communicate-0.12.2.tgz`, 631,369 bytes, 381 files |
| sha256 | `d0d256cd6e5ac41ec8f7f8be8c00b54dfdb1fbcabc5f884c5c4cb89e7e97b95a` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/kimi-plugin-source-2026-11-01.md).
This is not a published release. The version remains `0.12.2`.
Earlier candidate and release records retain their original provenance.

## Unreleased — commands right after an update

- Reclaiming old generations after an update no longer blocks ACC commands. The tree
  is deleted after the manager lock is released. Before, a command in that window could
  fail with "runtime unavailable; retry after the update" (#406).

| Development artifact | Value |
|---|---|
| Built from | `3f921d2f11ae8f04da152136d4df9e90f132f56f` |
| Tarball | `agents-can-communicate-0.12.2.tgz`, 631,235 bytes, 381 files |
| sha256 | `df561d10785a1b8d403baa237d61f2d92215a782986d93d1611fcbf7adfe41a9` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/reclaim-outside-lock-2026-11-01.md).
This is not a published release. The version remains `0.12.2`.
Earlier candidate and release records retain their original provenance.

## Unreleased — process start times across the repeated DST hour

- The managed runtime reads a process start time as UTC. When daylight saving time ended,
  start times in the repeated hour were read one hour early. The reused-pid check then
  misjudged running clients, and legacy update-helper retirement refused a verified
  helper (#402).

| Development artifact | Value |
|---|---|
| Built from | `0f1ef42a5eca437702c53e13cf97cd5e072c2336` |
| Tarball | `agents-can-communicate-0.12.2.tgz`, 630,786 bytes, 381 files |
| sha256 | `e3c01c49d72f25d779ababf7fd51af308f7e0949e1adce1afaa19871ef61ab47` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/process-start-utc-2026-11-01.md).
This is not a published release. The version remains `0.12.2`.
Earlier candidate and release records retain their original provenance.

## Unreleased — author attribution and related projects

- Identify Mykola Maksymenko as ACC's creator and maintainer in the README.
- Link the confirmed LinkedIn profile from README and npm author metadata.
- Link Agent Policy Kit and Automatis Skills as related open-source projects.

| Development artifact | Value |
|---|---|
| Built from | `9c296018aa25a42855653e4b5717fa6a5a22d0aa` |
| Tarball | `agents-can-communicate-0.12.2.tgz`, 629,986 bytes, 380 files |
| sha256 | `a01ea1d7416063fee2cf74d79d85ef735130b3b6b2f627325919d2614e4f834e` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/author-attribution-2026-10-30.md).
This is not a published release. The version remains `0.12.2`.
Earlier candidate and release records retain their original provenance.

## Unreleased — local context in Codex approval requests

- Codex guidance starts ACC commands with default permissions. A sandbox access failure
  uses approved escalation with the operation and local destination in that exact request.
  History reads identify `acc://` as local filesystem state, rather than an external sync
  destination. Sends identify the user's own local sessions and client socket.
- Doctor distinguishes an installed participant rule from unverified runtime approval.
  Existing generated rules migrate their comments; operator edits remain intact.
- A real Codex command test exercises the installed package through a deterministic local
  model/reviewer, including restricted state access, exact history receipts, send recording
  and enforced rejection. It does not establish an OpenAI model's judgment.

| Development artifact | Value |
|---|---|
| Built from | `a3765c5807ea272176ae32d1b966e99980251de2` |
| Tarball | `agents-can-communicate-0.12.2.tgz`, 629,756 bytes, 380 files |
| sha256 | `1528df809be8bbcb5d04eb10b4e52f7891fb7679d497090aebfdfd655df4bd14` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/codex-command-review-2026-10-28.md).
This is not a published release; the package version remains `0.12.2`.
Earlier candidate and release records retain their original provenance.

## Unreleased — reads without the event log

- A transaction that only reads no longer lists the event log (#307). Every transaction found
  the next event sequence before it ran, by listing every event file, so each hook's reads grew
  with the workspace's history. A transaction now finds the sequence when it commits an event
  or a journal, still under the writer mutex. Beside 10,000 events, a receipt read lists no
  event file instead of 10,011 and takes 6.5 ms instead of 28.8 ms, about what it takes beside
  100. A write still lists the log once, when it commits. A store whose sequence is exhausted
  now refuses only the writes that need one, and a transaction whose last sequence would pass
  the safe range publishes nothing, where two of its events could before share a name.

| Development artifact | Value |
|---|---|
| Built from | `60bc92db4c47afeafc726544d59e1f1fb06643a5` |
| Tarball | `agents-can-communicate-0.12.2.tgz`, 628,383 bytes, 380 files |
| sha256 | `2683bdca07d20209cb7595672b38fdf409774ef8afae1888ff627b7d318e63e1` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/unreleased-readonly-sequence.md).
This is not a published release; the package version remains `0.12.2`.
The earlier candidate and release records below retain their original provenance.

## Unreleased — inbox reads without the backlog

- An inbox read no longer reads the workspace's backlog (#306). An exact read and a page listed
  every message and every receipt in the workspace, then kept the reader's, so a hook that read
  one message read everything addressed to other participants and the reader's acknowledged
  history too. They now load the reader's own records, by id and through two new indexes. Beside
  270 messages to someone else, a page reads 52 records instead of 608 and takes 5.6 ms instead
  of 32.5 ms, as it does beside none; an exact read reads 4 records instead of 608.
- **This is store contract 8.** As with contract 7, the update waits until no client session
  still runs older ACC code, then moves each workspace's store by itself: it writes the message
  obligation into each note its reader has retrieved, builds the new index cache and removes the
  old one. Messages keep their bytes, and so does every other receipt. ACC 0.12.x and older then
  refuse the store, and `acc doctor --migrate-store` waits until the new runtime is active. See
  [Upgrading](docs/UPGRADING.md#store-contract-7-to-8).
- A page whose index cache is missing, stale or cannot be published reads every record once, as
  before, and builds the index: 10 ms instead of 5.5 beside no backlog, 44 ms instead of 33 beside
  270 messages. The next read is warm, except in a data home the process may only read.

| Development artifact | Value |
|---|---|
| Built from | `4a869ce7b60d718f2a1e273d594d487b74f88883` |
| Tarball | `agents-can-communicate-0.12.2.tgz`, 627,984 bytes, 380 files |
| sha256 | `4cc393f5d624156366ce49e69ef5641c73bc13b17a6ebda3136f9524a05b5f91` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/unreleased-inbox-reads.md).
This is not a published release; the package version remains `0.12.2`.
The earlier candidate and release records below retain their original provenance.

## Unreleased — attention reads each receipt once

- Explicit local documentation gates keep documentation receipts separate from full-suite
  proof (#351). Compatibility and ref-policy tests retain real gate checks while avoiding
  redundant fixture hook executions.

- Attention no longer grows with the square of a session's own requests (#305). To find the
  recipients of a request who are not online, ACC filtered every receipt in the workspace once
  for each request the session had sent, also when every request was acknowledged. At 8,000
  requests that was 64 million receipt visits and about a third of a second for each hook that
  computes attention; at 16,000, a second. ACC now reads the receipts once, kept per request in
  their own order. The attention items, their order and their wording are unchanged. Measured
  against the code before, a session with 8,000 requests computes attention in 4.4 ms instead
  of 340 ms, and the receipt visits grow with the receipts instead of with their square.

| Development artifact | Value |
|---|---|
| Built from | `5b90eb75825557731e6ce01fd62df8b9e71461f3` |
| Tarball | `agents-can-communicate-0.12.2.tgz`, 621,745 bytes, 380 files |
| sha256 | `eda33a3331fbe663260634037738f3d49163cc64366f07fac55298fa3a84ec8e` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/unreleased-attention-receipts.md).
This is not a published release; the package version remains `0.12.2`.
The earlier candidate and release records below retain their original provenance.

## 0.12.2 — release candidate

- A process that may not use ACC's state is told so (#316, #334). Before, when a client
  sandbox or host policy denied ACC's data home, every command answered `runtime
  unavailable; retry after the update or run acc update to recover`, and `acc doctor`
  reported `unavailable_during_update`, while the runtime was ready and nothing was pending.
  This was seen in ChatGPT Work Mode and in a Codex chat without ACC's rules file. Commands
  now exit 4 with `reasonCode: state_access_denied`. They name the refused operation, say
  whether it was a read or a write, state the real update state, and point to a process that
  can use the data home. `acc doctor` reports `scope: runtime` and
  `workspaceInspection: state_access_denied`. Hooks still fail open and name only the refused
  code. A control record that points outside the runtime directory keeps the ordinary text,
  and the launcher prints no path with control bytes.

| Candidate artifact | Value |
|---|---|
| Built from | `16fd32fafdf92ed61768f20437930d2d296065e4` |
| Tarball | `agents-can-communicate-0.12.2.tgz`, 621,659 bytes, 380 files |
| sha256 | `d1fa01057ad07394bc60f76ca718d2268d6fac7a4c5802bc33f212e21db058c4` |

The exact archive passed package verification and an upgrade from published 0.12.1. Its own
updater activated this archive while the old MCP process stayed alive. It wrote a launcher set
with the new module, and under a sandbox the stable CLI and hook named the refused write. With
real Codex 0.164.0, a sandboxed chat without ACC's rules file was told that the write was
refused, and with the rules file the chat sent and claimed. Separately packed source passed 25
managed-update checks, and two real-client model-stub checks with Claude Code 2.1.311 and
Codex 0.164.0. See [release evidence](docs/release-evidence/v0.12.2.md). This candidate is not
published.

## Unreleased — a refused state write is named as such

- When a client sandbox or host policy denies writes under ACC's data home, ACC now says so.
  Before, runtime admission failed, and every command answered `runtime unavailable; retry
  after the update or run acc update to recover`. `acc doctor` reported
  `unavailable_during_update` while the runtime was ready and nothing was pending (#316,
  seen in ChatGPT Work Mode and in a Codex chat without ACC's rules file). Commands now exit
  4 with `reasonCode: state_access_denied`, name the refused operation, whether it was a
  read or a write, and the real update state, and point to a process that can use the data
  home. `acc doctor` reports
  `scope: runtime` and `workspaceInspection: state_access_denied` with the refusal. Hooks
  still fail open, and name only the refused code.

| Development artifact | Value |
|---|---|
| Built from | `2d0c241d05be2cee6778a95c74ae32c6322302f2` |
| Tarball | `agents-can-communicate-0.12.1.tgz`, 621,657 bytes, 380 files |
| sha256 | `460b8c124569c4029fadf08d8aafd0966a4e54288c25f087394b4567fefde578` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/unreleased-state-access-denied.md).
This is not a published release; the package version remains `0.12.1`.
The earlier candidate and release records below retain their original provenance.

## 0.12.1 — release candidate

- New Codex chats no longer open in ACC's permission profile `acc-workspace`, which Codex
  Desktop showed as a selected approval mode. From Codex 0.164.0, a command that ACC's rules
  file allows runs outside the sandbox without the model asking, so ACC's commands do not
  need the profile. ACC keeps it defined for a chat that selects it and selects
  `default_permissions = ":workspace"`, Codex's own workspace mode, inside its block. An
  update moves a config 0.12.0 set to the profile back. ACC still selects its profile on
  Windows, with a foreign or edited rules file, and with Codex older than 0.164.0 (#329,
  #330).
- ACC recognises its own Codex entries after another program rewrote `config.toml` and
  removed their comment markers. On the maintainer's machine that failed the 0.12.0 update,
  and every ACC command answered `runtime unavailable` until it was resolved. Only entries
  that hold exactly what ACC writes are adopted; anything else is refused or preserved as
  before (#329, #330).
- The Codex skill tells the agent to put ACC's wrapper first and alone in every ACC command,
  reads and claims included (#330).
- A mode line that was the last line of `config.toml`, with no newline, no longer blocks a
  migration or an uninstall after Codex appended its hook trust entries (#330).
- ACC verifies the daemon that Codex 0.164.0 starts with `--analytics-default-enabled`.
  Before, a fresh-home `acc install` exited 4, status-time discovery found no Codex chats,
  and doctor could not verify the service while no chat was loaded (#331, #332).

| Candidate artifact | Value |
|---|---|
| Built from | `1b808989fc083b874dfd0223571e4098df34d2c6` |
| Tarball | `agents-can-communicate-0.12.1.tgz`, 618,877 bytes, 379 files |
| sha256 | `83de5dbb0c0b8ce8f8648a2cf012a2e5032d3188a21ccbb386198cce11bd25d7` |

The exact archive passed package verification and an upgrade from published 0.12.0 in two
setups. With detection shims, its own updater activated this archive while the old MCP
process stayed alive, the held question was answered afterwards, and all 379 archive files
were installed with the same bytes. With real Codex 0.164.0, the update moved a config
0.12.0 had set to `acc-workspace` to `:workspace`, and a sandboxed Codex chat sent and
claimed through the rules file before and after. Separately packed source passed 24
managed-update checks, and two real-client model-stub checks with Claude Code 2.1.310 and
Codex 0.164.0. See [release evidence](docs/release-evidence/v0.12.1.md). This candidate is
not published.

## Unreleased — ACC's Codex profile is available, not the default

- New Codex chats no longer open in ACC's permission profile `acc-workspace`. Codex Desktop
  showed it as a selected approval mode next to "Ask for approval" and "Approve for me". From
  Codex 0.164.0, a command that ACC's rules file allows runs outside the sandbox without the
  model asking, so ACC's commands do not need the profile. ACC still defines the profile for
  a chat that selects it. The config selects `default_permissions = ":workspace"`, Codex's
  own workspace mode, inside ACC's block, since Codex refuses a defined profile with no
  selection. A workspace mode of the user's own moves into that block and comes back on
  uninstall. An update moves a config ACC had set to its profile back.
- ACC still selects its profile where the rule cannot carry its commands: on Windows, with
  a foreign or edited rules file, and with Codex older than 0.164.0.
- The Codex skill tells the agent to put ACC's wrapper first and alone in every ACC
  command, reads and claims included: a chat outside ACC's profile reaches ACC's state only
  through the rule.
- A mode line that was the last line of `config.toml`, with no newline, no longer blocks a
  migration or an uninstall once Codex has appended its hook trust entries after ACC's
  blocks. ACC restores the line on a line of its own.
- ACC recognises its own Codex entries when a rewrite of `config.toml` dropped their
  comment markers (#329). On the maintainer's machine another program sorted the file and
  removed every comment. The 0.12.0 update then refused the Codex refresh, and until that
  was resolved, every ACC command answered `runtime unavailable`. Entries that hold
  exactly what ACC writes are adopted and marked again: the marketplace and the plugin
  together, the profile only with all of ACC's grant tables, sockets ACC grants now with
  Codex's control socket among them, and nothing else naming it.
  Anything else is refused or preserved as before, and a comment among them stays. The
  mode and `network_proxy` setting ACC had moved aside cannot come back after such a
  rewrite; uninstall then leaves Codex's read-only default, never a wider one.

| Development artifact | Value |
|---|---|
| Built from | `2a0ede89301a9c8bee51e85147ac5da6005eb612` |
| Tarball | `agents-can-communicate-0.12.0.tgz`, 618,878 bytes, 379 files |
| sha256 | `979b83cf35ab4936d50ef5bae104e01b700d00880c4f7aec07cc473e4e9c1070` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/unreleased-codex-profile-not-default.md).
This is not a published release; the package version remains `0.12.0`.
The earlier candidate and release records below retain their original provenance.

## Unreleased — the Codex 0.164.0 daemon is verified

- ACC verifies the daemon that Codex 0.164.0 starts (#331). That daemon runs with a new
  launch option, `--analytics-default-enabled`, before `--managed-daemon`. ACC accepted
  only `--managed-daemon` there, so it reported `daemon_identity_unavailable` for a healthy
  service:
  - on a Codex home whose service had never run, `acc install` reported "1 failed" and
    exited 4;
  - status-time discovery of Codex chats that had not fired a hook yet found none;
  - while no chat was loaded, install and doctor could not verify the service.

  ACC now accepts any option-shaped word after `--listen unix://`. The managed executable,
  its start time and its socket still prove the identity, and any other word on the command
  line is still refused.

| Development artifact | Value |
|---|---|
| Built from | `98900b81782e7cebd360084486d0a202d4a7b2af` |
| Tarball | `agents-can-communicate-0.12.0.tgz`, 614,044 bytes, 378 files |
| sha256 | `c971a79a4f2648c1fb6161c8a6a8683c1a6596d9bd9b11443eb30748c064f7a1` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/unreleased-codex-daemon-launch-option.md).
This is not a published release; the package version remains `0.12.0`.
The earlier candidate and release records below retain their original provenance.

## 0.12.0 — release candidate

- A message left for a session that ended now reaches the rest of the room. A new
  session of the same client is another participant and inherits no inbox, so an answer
  to a session that had exited stayed queued, and nothing told anyone (#320, from
  discussion #180). Every other participant, except the sender, is now told once with the
  new attention kind `left_for_ended_session`. The notice names the message and the history
  read that shows it without changing its receipt. It covers messages sent in the last
  7 days, the 5 newest (#324).
- Renewing a lapsed claim is refused with a conflict that names the claim's resource and
  expiry. Before, renewal could leave two live exclusive claims on one file. Acquiring the
  resource again reuses the lapsed record when the resource is still free (#295, #319).
- On macOS, Antigravity desktop TCP discovery asks `lsof` to avoid blocking filesystem
  calls, so a stalled mount does not consume its discovery budget (#318).
- The README opens with ACC's linked mark, and the Codex plugin declares a logo, a
  composer icon and the brand blue (#326). The README also shows the Awesome Claude Code
  badge (#289, #321).
- Development only, not in the package: test diagnostics that print a hanging file's
  failure and the resources holding it, and the cleanup order that made one test hang on
  CI (#322, #323, #327).

| Candidate artifact | Value |
|---|---|
| Built from | `ef89cc06d6edc5cdfe50475706dff4ece0f5fdf9` |
| Tarball | `agents-can-communicate-0.12.0.tgz`, 613,912 bytes, 378 files |
| sha256 | `70b6288152a441ab64d63f407da96d4e92782797672513bef5e075dace9da6a8` |

The exact archive passed package verification and an upgrade from published 0.11.1. Its
own updater activated this archive while the old MCP process stayed alive. The question
that process held was answered afterwards, and all 378 archive files were installed with
the same bytes. Separately packed source passed 24 managed-update checks, and two
real-client model-stub checks with Claude Code 2.1.310 and Codex 0.164.0.
See [release evidence](docs/release-evidence/v0.12.0.md). This candidate is not published.

## Unreleased — Antigravity TCP discovery avoids blocking filesystem calls

- On macOS, Antigravity desktop TCP discovery asks `lsof` to avoid blocking
  filesystem calls, so a stalled mount does not consume its discovery budget.
  Linux discovery flags are unchanged.

| Development artifact | Value |
|---|---|
| Built from | `463b4c6f6de0a85ce1c798910615b91f28c96c05` |
| Tarball | `agents-can-communicate-0.11.1.tgz`, 613,912 bytes, 378 files |
| sha256 | `e2596970e36b23811f6141d4acdb98d902666b0dbcb9dafbdd881c333f0fbeb6` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/unreleased-antigravity-tcp-discovery.md).
This is not a published release; the package version remains `0.11.1`.
The earlier candidate and release records below retain their original provenance.

## Unreleased — the linked ACC mark

- The README opens with ACC's new mark: two open rings hooked into each other, the
  same file getacc.dev serves, so GitHub and npm show one mark.
- ACC's Codex plugin now declares a logo, a composer icon and the brand blue
  `#3158C3`. Codex CLI 0.164.0 reports all three for the installed plugin, and both
  icon paths resolve to the files the plugin carries. Before, the plugin declared
  none of them.

| Development artifact | Value |
|---|---|
| Built from | `a04c5be741d2f285f457a31b2aab615c9ba8ac30` |
| Tarball | `agents-can-communicate-0.11.1.tgz`, 613,815 bytes, 378 files |
| sha256 | `016da2cd4d57b21f3e5d14b8d088a1d0ad27150634e928417fcc0f81ca6798bb` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/unreleased-linked-mark.md).
This is not a published release; the package version remains `0.11.1`.
The earlier candidate and release records below retain their original provenance.

## Unreleased — messages left for a session that ended

- A message whose recipient has no session left is now reported to the other sessions in
  the room. Before, nothing read it: a new session of the same client is another
  participant and inherits no inbox, and the sender was told only while the message had an
  obligation, which an answer never has (#320, from discussion #180). The new attention kind
  `left_for_ended_session` names the message and the history read that shows it without a
  change to its receipt. Each participant is told once, the sender never, for messages sent
  in the last 7 days, the 5 newest. A co-recipient is not told, and a recipient whose
  session is only paused does not count. The notice carries ids only, never the
  peer-written subject, and reads the receipts in one pass.
- Every agent skill and the protocol describe the new kind.

| Development artifact | Value |
|---|---|
| Built from | `6f81fd83911dd69b84ed2f99640dcd29ca047f0f` |
| Tarball | `agents-can-communicate-0.11.1.tgz`, 613,373 bytes, 376 files |
| sha256 | `5c55b8b608b31b53fdd0014884c096bf5dad6e1f8d68b0b70e1743b3677667ad` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/unreleased-messages-for-ended-sessions.md).
This is not a published release; the package version remains `0.11.1`.
The earlier candidate and release records below retain their original provenance.

## Unreleased — Awesome Claude Code badge

- The README shows the Awesome Claude Code badge, since ACC is listed there (#289).

| Development artifact | Value |
|---|---|
| Built from | `c2dddad5a5c9d487d0f7a2f5fa02ad8732e49121` |
| Tarball | `agents-can-communicate-0.11.1.tgz`, 611,323 bytes, 376 files |
| sha256 | `e222d53d3bd81b012918c05e37ec6546b4e17e05bb24bc2e1dda9e8ccd4bc208` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/unreleased-awesome-badge.md).
This is not a published release; the package version remains `0.11.1`.
The earlier candidate and release records below retain their original provenance.

## Unreleased — a lapsed claim is acquired again

- Renewing a claim whose lease has lapsed is refused with a conflict. Another session
  may have acquired the resource exclusively by then, and renewal checked only
  ownership, so two sessions could each hold a live exclusive claim on one file and
  the rightful holder could no longer renew its own (#295, reported with an exact
  reproduction by @vishalhabib99). Acquiring the resource again repeats the conflict
  check and reuses the lapsed record when the resource is still free; the expiry is
  read inside the same transaction as the write. The refusal names the claim's resource
  and expiry, so the caller knows what to acquire again.

| Development artifact | Value |
|---|---|
| Built from | `58d9b81d0df465a087973d37b9ec6912e1453a04` |
| Tarball | `agents-can-communicate-0.11.1.tgz`, 611,263 bytes, 376 files |
| sha256 | `a5124ecb26bfca9eb9cfd8040d5229d5932d51ce0a1c5ac1b9bba490e278d6f5` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/unreleased-renew-lapsed-claim.md).
This is not a published release; the package version remains `0.11.1`.
The earlier candidate and release records below retain their original provenance.

## 0.11.1 — release candidate

- A hook's cost no longer grows with everything its workspace ever held: each stored
  record is read once a hook, and a heartbeat reads its own session. On a copy of a real
  data home a turn took 1.0 s in an ordinary workspace and 3.2–3.8 s in one with 2,234
  sessions, where starts timed out and continued without context; the same turns take
  0.29–0.41 s (#298, #300).
- The Claude Code indicator no longer prints "could not read this session's state" in
  every open session on a loaded machine. Each read has five seconds, and only three
  failed reads in a row show `!` (#293).
- A session that started without finding its client process finds it on the next
  prompt, instead of reporting `client_process_unknown` with no live delivery for its
  whole life. On macOS and Linux the hook reads only its own chain of parent processes
  (#294).
- Commands, indicator reads and message delivery load only the client adapters and
  modules they use. On windows-latest `acc version` starts in 89 ms instead of 284 ms
  and an indicator read in 143 ms instead of 244 ms (#270, #296).
- Development only, not in the package: the store symlink check no longer depends on
  timing (#250, #297), and validation reuse and bounded CI (#299).

| Candidate artifact | Value |
|---|---|
| Built from | `80d51698e39ca20b7af19457b8b80d83caf366b0` |
| Tarball | `agents-can-communicate-0.11.1.tgz`, 610,941 bytes, 376 files |
| sha256 | `a4f76437f39c15f48585949b0d4e8d4fc8f968ed3b8e6ae57e521d9d81191af3` |

The exact archive passed package verification and an upgrade from published 0.11.0:
its own updater activated this archive while the old MCP process stayed alive, the
question it held was answered afterwards, and all 376 archive files were installed
with the same bytes. Separately packed source passed 24 managed-update checks and two
real-client model-stub checks with Claude Code 2.1.296 and Codex 0.162.1.
See [release evidence](docs/release-evidence/v0.11.1.md). This candidate is not published.

## Unreleased — a hook reads each stored record once

- A hook's cost no longer grows with every message, receipt and session its workspace
  ever held. Each turn read every message and receipt three times, and its heartbeat
  every session. On a copy of a real data home a turn took 1.0 s in an ordinary
  workspace and 3.2–3.8 s in one with 2,234 sessions, where starts passed the
  five-second budget and continued without context. The same turns now take
  0.29–0.41 s (#298).
- The closing status a hook read for nothing in production is read only on request; the
  turn's context reads the store once; a heartbeat reads its own session; and records
  of one kind are read sixteen at a time.

| Development artifact | Value |
|---|---|
| Built from | `a0d76652d5162449cc5e22ab8eb4f0bd5adb4536` |
| Tarball | `agents-can-communicate-0.11.0.tgz`, 610,942 bytes, 376 files |
| sha256 | `f643015af49bd3051ba2343d685a2779c80fd66b600b2662e971558cbf4a2e21` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/unreleased-hook-read-cost.md).
This is not a new published release.
The package version remains `0.11.0` until a release prepares its own.

## Unreleased — a placed swap for the store symlink check

- The required check that an ancestor swapped for a symlink cannot serve another
  directory in the store no longer depends on timing. It swaps the ancestor at every
  step of the walk through the walk's own seam and requires a refusal each time, and
  the original directory before and after. Before, it raced a swap loop and failed on
  a loaded runner when no walk happened to fit between two swaps (#250).
- The free-running race is kept as `tests/stress/ancestor-symlink-race.mjs`, run on
  request.

| Development artifact | Value |
|---|---|
| Built from | `7a8f008876817af46aaa6f71c3e89f543508d7cb` |
| Tarball | `agents-can-communicate-0.11.0.tgz`, 610,302 bytes, 376 files |
| sha256 | `e5a6d903af543388648dc149eb3b90214ae780b5197f68d00a2e3d105f91d5dc` |

Only tests changed; the archive passed package verification. See
[development evidence](docs/release-evidence/unreleased-store-symlink-placed-swap.md).
This is not a new published release.
The package version remains `0.11.0` until a release prepares its own.

## Unreleased — load only the modules a command needs

- `acc version` and `acc help` load 33 modules instead of 234: no client adapter, no
  store and no router. An indicator read, which a client runs every few seconds, loads
  92 instead of 199, with its own client's adapter only. `acc status` loads the
  adapters of the clients present, and a sent message loads its recipients' adapters
  when it offers to them (#270).
- On windows-latest `acc version` started in 89 ms instead of 284 ms, and an indicator
  read in 143 ms instead of 244 ms. A hook already loaded only its own adapter and
  started about 4 percent sooner.
- A test fails when `version`, `help`, `status`, an indicator read or a hook loads a
  client adapter it does not serve.

| Development artifact | Value |
|---|---|
| Built from | `cacecc2d5696731254128fb5a7c553cb93cca224` |
| Tarball | `agents-can-communicate-0.11.0.tgz`, 610,302 bytes, 376 files |
| sha256 | `e5a6d903af543388648dc149eb3b90214ae780b5197f68d00a2e3d105f91d5dc` |

The exact archive passed package verification. See
[development evidence](docs/release-evidence/unreleased-load-only-needed-modules.md).
This is not a new published release.
The package version remains `0.11.0` until a release prepares its own.

## Unreleased — find a client the session start missed

- A session whose start could not find its client process now finds it on the next
  prompt. Before, it reported `client_process_unknown` and had no live delivery for its
  whole life. At load average 56–84 the start's process table read took longer than its
  1 s limit.
- On macOS and Linux the hook reads only the chain from itself up to the client, one
  `ps -p` per process. On this Mac that took 8–12 ms instead of 77–83 ms for the whole
  table, which took 830–1430 ms at load average 69.

| Development artifact | Value |
|---|---|
| Built from | `ca134908b3e428adefe60bdc05d409519f84253b` |
| Tarball | `agents-can-communicate-0.11.0.tgz`, 609,126 bytes, 374 files |
| sha256 | `78625791a732a9f081638423cecec30e1009667dd2329bce01860176d5c0bef3` |

The exact archive passed package verification. The hook runner, run under a real
Claude Code process with a slow `ps` at session start, bound the session to that
process on the first prompt; the previous build never did. See
[development evidence](docs/release-evidence/unreleased-client-lookup-retry.md).
This is not a new published release.
The package version remains `0.11.0` until a release prepares its own.

## Unreleased — Claude indicator read bound

- The Claude Code indicator no longer prints "could not read this session's state"
  for reads that Claude stopped waiting for. On a loaded Mac the reader's start took
  up to 1.3 s inside Claude, and the 1.2 s bound killed reads that would have answered.
- Each read now has five seconds. A failed or unanswered read keeps the last observed
  state; three in a row show `!` and print one diagnostic. A slow read says so and does
  not suggest reinstalling.

| Development artifact | Value |
|---|---|
| Built from | `03c12de4688a3044fb190c8c27af703a445165c0` |
| Tarball | `agents-can-communicate-0.11.0.tgz`, 608,110 bytes, 374 files |
| sha256 | `20c9240f7bdb5ce180082e2cbf086097d17a609820befae7cc751d2b31552c01` |

The exact archive passed package verification. In the real Claude Code 2.1.296 TUI,
a reader that answered slowly on every second read made the previous module print
the diagnostic 8 times in 100 s and the new module none. See
[development evidence](docs/release-evidence/unreleased-claude-indicator-read-bound.md).
This is not a new published release.
The package version remains `0.11.0` until a release prepares its own.

## 0.11.0 — combined release candidate

- Ship atomic batch claim/release from PR #291 together with the per-session
  indicators from PR #288, including its latest review and test-cleanup fixes.
- Optional Claude Code, Antigravity CLI, Kimi Code and Grok indicators show
  reception and failures while preserving the user's footer configuration.
- Antigravity preserves user replacements across updates. Optional diagnostic
  writes do not delay offers or delivery to the next participant.
- Preserve the independent-session positioning documentation and all earlier
  source, artifact and native capture records.

| Candidate artifact | Value |
|---|---|
| Built from | `2244dba7a94ab27fe6c7152f813cfd1ab49b26b2` |
| Tarball | `agents-can-communicate-0.11.0.tgz`, 607,574 bytes, 374 files |
| sha256 | `dea2bb1d94212f35099f4b90e03cf99020ff574def26d4da757c1feda046c521` |

The exact archive passed package verification and an upgrade from published
0.10.4 with the old MCP process alive, preserved question/configuration, and all
374 source/archive/installed files equal. The CLI and read-only indicator survived
removal of the initial npm installation. A repack after the test-only cleanup fix
produced identical bytes. Separately packed source passed 31 managed, indicator
and migration checks, plus two real-client model-stub checks. The browser preview
used production rendering and filesystem fixtures.
See [combined candidate evidence](docs/release-evidence/v0.11.0.md) for provenance.
This candidate supersedes the earlier batch-only candidate below and is not published.

## 0.11.0 — release candidate

- Acquire and release multiple resources atomically through repeated CLI selectors
  or MCP arrays (#290, PR #291). Conflicts change no claims or existing leases.
- `release --all` releases only this session's claims and keeps presence and intent
  open. Existing scalar results and single-target force release remain compatible.
- Batch conflict text identifies each requested resource and blocking owner.
  CLI help and all six bundled skills describe the new commands and retry behavior.
- Documentation distinguishes independently opened peer sessions from vendor-managed
  delegation and preserves the previously uncommitted positioning work.

| Candidate artifact | Value |
|---|---|
| Built from | `a519de8eb65e6bea6df6152aaf97d82133f4dbc5` |
| Tarball | `agents-can-communicate-0.11.0.tgz`, 588,778 bytes, 354 files |
| sha256 | `b466c866f1901582de2f89428dfb9f0600821bc45d4e027ba44637c232f08c87` |

The exact archive passed clean package verification and an upgrade from published
0.10.4 with a live MCP process and preserved question/configuration. All 354 source,
archive and installed files matched. Separately packed source passed 27 managed/store
checks and real Claude Code/Codex hook delivery and idle Claude inbox wake against
a local model stub. The full suite passed: 3288 tests, 8 skips, no failures.
See [0.11.0 candidate evidence](docs/release-evidence/v0.11.0.md) for provenance and limits.
This candidate is not published; earlier release records retain their original facts.

## Unreleased — per-session ACC indicator

- Optional Claude Code, Antigravity CLI, Kimi Code and Grok indicators show incoming reception as
  `ACC ●`, `ACC ● · turn`, or `ACC ● · inbox`. Known failures retain `!` and the
  available fallback, with an explanation and recovery step (#284).
- All supported clients use the same fixed green for the healthy dot. In Claude Code the
  glyph is bold and non-dim; the name and qualifier retain the ordinary footer
  color, with no background.
- Antigravity colors only the glyph even when the status command runs through a
  pipe. Existing installed commands use the correction without new arguments.
- Kimi and Grok compose an existing status command or available native footer
  fields. Kimi's snapshot cannot retain goal/task badges and thinking effort; its
  native context line remains. TOML ownership preserves later user edits.
- Prior footer commands are stopped on timeout, excessive output and indicator cancellation.
  A detached Node launcher preserves Windows shell input and output during cleanup.
  Equal-time delivery observations retain caller order, so an older worker cannot
  overwrite a newer success or failure.
- Antigravity retains user replacements and removals across repeated updates.
  Optional offer diagnostics no longer delay delivery to the next participant.
- The indicator reads local state without ACC writes or client socket probes.
  Idle sessions remain active when a delivery lease expires. A failed send or
  endpoint verification is a separate observation.
- `acc install --indicator on|off` preserves the user's status-line configuration
  and the saved preference across updates. The managed reader follows the active
  generation without taking a runtime lease.

| Candidate artifact | Value |
|---|---|
| Built from | `dda4ec9978ef2823b83f6ccfdce32cb3fb188480` |
| Tarball | `agents-can-communicate-0.10.4.tgz`, 607,055 bytes, 374 files |
| sha256 | `609b6c36c820dcff2530666bb9e50630d67d4ccfeeee1db6f9e47c78b3fe526d` |

The exact archive passed clean installation verification. The feature's packed
integration check exercised the installed module and stable reader after removal
of the original package. See [verification and limits](docs/release-evidence/unreleased-status-indicator.md).
This is an unpublished development candidate. Existing release records retain
their original source and artifact facts.

## Unreleased — atomic batch claim and release

- CLI repeated selectors and MCP arrays acquire or release complete resource sets
  atomically (#290). A failed acquisition leaves existing claims and leases unchanged.
- `release --all` releases only the current session's claims and keeps presence and
  intent open. Scalar results and single-target force release remain compatible.
- Batch conflict text identifies requested resources and blocking owners. Help and
  all six bundled skills describe batch operations and retry behavior.

| Development artifact | Value |
|---|---|
| Built from | `6eb44d324b4bd9a248f334506a994c77fe9e1577` |
| Tarball | `agents-can-communicate-0.10.4.tgz`, 588,255 bytes, 354 files |
| sha256 | `0f7ec890fc2b5da2d3d9bf3701bfd670eafb475be2a29dd1d0888040f3b4c1a1` |

The exact archive passed clean package verification. Installed CLI/MCP batches,
independent-process contention, and generation checks passed; mutations caught
partial acquisitions, releases, and missing text diagnostics. See
[development evidence](docs/release-evidence/unreleased-batch-claims.md).
This is not a new published release. Earlier records retain their original provenance.

## 0.10.4 — release candidate

- Codex sender permission failures remain `transport_permission_denied` instead
  of an unavailable-recipient diagnosis, including during expired binding refresh
  (#285, PR #286).
- The CLI prints the original retry key. The refreshed Codex skill uses approved
  execution for outgoing commands and reuses the recorded message on retry.
- Verification isolates client homes, supports reduced file concurrency on busy
  hosts, preserves POSIX test scope on Windows, and controls retirement-test time.

| Candidate artifact | Value |
|---|---|
| Built from | `c116ce943b16cc0e7875d5ece47da5d36acf78b1` |
| Tarball | `agents-can-communicate-0.10.4.tgz`, 583,640 bytes, 351 files |
| sha256 | `f714e20ce25f3f50ce5bf619ed6edbbc15ab9dd6391b3f1c4326b8b4c80aed5d` |

The exact archive passed clean package verification and 27 managed/store checks.
The published 0.10.3 updated to these bytes with a live MCP process, preserved the
question and configuration, and refreshed the skill. Real-client hook delivery,
Claude idle wake, and Codex approved retry with automatic wake passed locally.
See [0.10.4 release evidence](docs/release-evidence/v0.10.4.md) for provenance and limits.
Earlier records below retain their original source and artifact facts.

## Unreleased — Codex sender permission recovery

- Codex socket metadata and endpoint permission failures now remain
  `transport_permission_denied`, including during an expired binding refresh (#285).
- The CLI prints the original retry key. The Codex skill uses approved execution
  for outgoing ACC commands and retries the recorded message without a duplicate.
- The test runner isolates client-home overrides from installation fixtures.

| Candidate artifact | Value |
|---|---|
| Built from | `9f86a40ba2fdb87b3d89fa1e0061cef1ad4a6d35` |
| Tarball | `agents-can-communicate-0.10.3.tgz`, 583,402 bytes, 351 files |
| sha256 | `858127d3d57d07ca66e720a44dfdc3d7bac8078ab9ef79de9dfd21e9bb2dba97` |

The installed candidate delivered one recorded message after a sandbox denial and
an approved retry. The real Codex 0.162.0 receiver started automatically and wrote
its test marker. See [verification and limits](docs/release-evidence/unreleased-codex-sender-permissions.md).
This development candidate is not a new release. Existing release records below
retain their original provenance.

## 0.10.3 — release candidate

- A process that has exited but that its parent has not collected (a zombie) no longer counts
  as a live client (#280, PR #282). A native binding, an ACC lease and a pin that name one hold
  nothing, and the pending generation's refresh removes zombie bindings and leases for an older
  activator. The Codex maintenance job confirms a daemon stop that leaves one and starts the
  service again. On the maintainer's Mac the Codex daemon stayed a zombie under Codex's own
  pid-update-loop and kept 0.10.2 pending.
- `acc doctor` no longer reports a failed or cancelled maintenance job once its release is
  active (#281, PR #282).

| Candidate artifact | Value |
|---|---|
| Built from | `d1f1a5bc788a76d8f586415ce5ec598e025a4638` |
| Tarball | `agents-can-communicate-0.10.3.tgz`, 582,379 bytes, 351 files |
| sha256 | `94bff1849b8abd642d576fa0f5c71806d2012108c3ccac43a5119b82acc1025f` |

The exact archive passed clean installation verification, the 24 managed-update packed checks
and the 3 store-migration packed checks. The published 0.9.1 updated itself to these bytes past
a live 0.9.1 process once it exited, past stale bindings, a reused pid and a zombie; with a
pending 0.10.2 it staged these bytes in its place without help. The published 0.10.0, 0.10.1
and 0.10.2 updated themselves at once. See [0.10.3 release evidence](docs/release-evidence/v0.10.3.md)
for verification and limits. Earlier development records below retain their original provenance.

## Unreleased — a zombie has exited, and doctor drops a failure its release outlived

- A process that has exited but that its parent has not collected (a zombie) no longer counts
  as a live client (#280). A native binding, an ACC lease and a pin that name one hold nothing,
  and the Codex maintenance job confirms a daemon stop that leaves one and starts the service
  again. A process state that cannot be read still holds. On the maintainer's Mac on
  2026-10-06, the Codex daemon that `daemon stop` ended stayed a zombie under Codex's own
  pid-update-loop: the job refused the restart and 0.10.2 stayed pending. The pending
  generation's refresh removes zombie bindings and leases for an older activator.
- `acc doctor` no longer reports a failed or cancelled maintenance job once its release is
  active (#281). On that Mac it said to run `acc update` to retry an update already done.

| Candidate artifact | Value |
|---|---|
| Built from | `1dded551bd9c7e3288e4af2a3eebf9b866c6ac3f` |
| Tarball | `agents-can-communicate-0.10.2.tgz`, 582,379 bytes, 351 files |
| sha256 | `b2bfac02ed99ae8de51a5c076fc42d2307791da2fae158620c371afc0d17ea47` |

This unpublished development archive was measured with `npm pack`. See
[the evidence](docs/release-evidence/unreleased-zombie-and-stale-maintenance.md).
The package version remains `0.10.2` until a release prepares its own.

## 0.10.2 — release candidate

- A native binding whose pid another program now has no longer holds a store-contract update
  (#276, PR #278). A client runs when it writes its binding, so a process that started after the
  binding was last written is not that client; the pending generation's refresh removes such
  bindings for an older activator. With 0.10.1 pending on the maintainer's Mac,
  chrome-devtools-mcp and two IntelliJ Tailwind helpers held three such pids.
- A pending release that cannot activate gives way to a newer one (#277, PR #278): `acc update`,
  and the automatic update once a check is due, stage the newer release in its place. A machine
  whose updater predates this clears a stuck pending release with `acc update --pin none`, then
  `acc update`, as the upgrade guide says.

| Candidate artifact | Value |
|---|---|
| Built from | `fb1222a1411cabf9ea539ce56008a479182778f8` |
| Tarball | `agents-can-communicate-0.10.2.tgz`, 580,985 bytes, 351 files |
| sha256 | `6e3d63508379246a971947ccd66c5e544e8a53932f4f95e9f179e85b40fa4ceb` |

The exact archive passed clean installation verification, the 24 managed-update packed checks
and the 3 store-migration packed checks. The published 0.9.1 updated itself to these bytes past
a live 0.9.1 process once it exited, past stale bindings and past a reused pid; with a pending
0.10.1 it reached them through the documented way out. The published 0.10.0 and 0.10.1 updated
themselves at once. See [0.10.2 release evidence](docs/release-evidence/v0.10.2.md) for
verification and limits. Earlier development records below retain their original provenance.

## Unreleased — a reused pid is no client, and a stuck pending update gives way

- A native binding whose pid another program now has no longer holds a store-contract update
  (#276). A client runs when it writes its binding, so a process that started after the binding
  was last written is not that client. With 0.10.1 pending on the maintainer's Mac, 3 of the 6
  holders were chrome-devtools-mcp and two IntelliJ Tailwind helpers on the pids of Claude Code
  sessions from 2026-09-30 to 2026-10-05; with this rule the holders are the 3 real clients. The
  pending generation's refresh removes such bindings for an older activator.
- A pending release that cannot activate no longer keeps a newer one out (#277). `acc update`,
  and the automatic update once a check is due, stage a newer release in its place. 0.10.1
  reached that machine only after `acc update --pin none` cleared 0.10.0; the upgrade guide
  says so for a machine whose updater predates this.

| Candidate artifact | Value |
|---|---|
| Built from | `2ff8cb9704616b0a3d93b83d8e030ff0bb528b9e` |
| Tarball | `agents-can-communicate-0.10.1.tgz`, 580,985 bytes, 351 files |
| sha256 | `7025372be6dcbdd67409781ae970d7387df1addfc280407ab0dbb3cbeaed91e5` |

This unpublished development archive was measured with `npm pack`. See
[the evidence](docs/release-evidence/unreleased-reused-pids-and-stuck-pending.md).
The package version remains `0.10.1` until a release prepares its own.

## 0.10.1 — release candidate

- The update from 0.9.x finishes once no 0.9.x session runs. 0.10.0 counted a native binding
  that names no client process as a live client forever, so on the maintainer's Mac it stayed
  pending behind 32 bindings left by sessions of 0.5.10 to 0.9.0 after every session had
  closed. 0.10.1 judges such a binding by its session record and removes the stale ones while
  it prepares the update; 0.9.x, which still counts them, then activates it by itself (#273,
  PR #274).
- From 0.10.0, 0.10.1 keeps store contract 7 and activates without waiting for open sessions;
  0.10.0 and 0.10.1 share a workspace.

| Candidate artifact | Value |
|---|---|
| Built from | `17e525713d3d5ddba69578081b174356f2549015` |
| Tarball | `agents-can-communicate-0.10.1.tgz`, 579,454 bytes, 351 files |
| sha256 | `b899b2ca496c2ee920ac3899ba6259e45ce534af05b2bc32d115d28a7cc94d8b` |

The exact archive passed clean installation verification, the 24 managed-update packed checks
and the 3 store-migration packed checks. The published 0.9.1 updated itself to these bytes,
also with stale bindings that the published 0.10.0 could not get past, and the published 0.10.0
updated itself without waiting for a live 0.10.0 process. See
[0.10.1 release evidence](docs/release-evidence/v0.10.1.md) for verification and limits.
Earlier development records below retain their original provenance.

## Unreleased — bindings that name no client stop keeping a store-contract update pending

- A native session binding that names no client process no longer holds a store-contract
  update forever (#273). It stops holding when its session record is gone, names an exited
  process, or, with no process recorded, is offline by ACC's presence rule: closed, or 30
  minutes without a heartbeat. A live recorded process, or a record that cannot be read, still
  holds. On the maintainer's Mac, 0.10.0 waited behind 32 such bindings written by 0.5.10 to
  0.9.0, and closing every client could not clear them (2026-10-06).
- Preparing an update removes these bindings, so 0.9.x, whose activator still counts them,
  activates the fixed release by itself.

| Candidate artifact | Value |
|---|---|
| Built from | `3d9d5a63e79785104cd1a4ca03b3a08043dbb01b` |
| Tarball | `agents-can-communicate-0.10.0.tgz`, 579,275 bytes, 351 files |
| sha256 | `39040602a43c3c5ed9eac6cc13fee8295c4daaa82961f478b50c34d666326ddb` |

This unpublished development archive was measured with `npm pack`. See
[the evidence](docs/release-evidence/unreleased-stale-native-bindings.md).
The package version remains `0.10.0` until a release prepares its own.

## 0.10.0 — release candidate

- Stores move to contract 7. A send and its retries read a rebuildable, bounded message and
  receipt index instead of rereading unrelated records: in a matched 60-send fixture, cumulative
  primary reads fall from 3900 to 360 (#241, PR #263).
- ACC migrates each workspace's store by itself right after the update activates, and the
  activation waits until no client runs 0.9.x code. Event, journal, message and receipt bytes
  stay as they were (PR #264).
- While a store waits for its migration, hooks fail open. Claude Code and Codex show a message
  about it, and plain `acc doctor` names `acc doctor --migrate-store`, which migrates it at once
  (PR #264).
- 0.9.x code refuses a contract-7 store, so 0.9.x and 0.10.0 never share a workspace.
- On Windows, a writer that waits for the store lock looks again when the lock's record is being
  deleted, instead of failing with "cannot safely open regular file" (PR #269).
- The README and docs lead with what ACC is for: messages between sessions in different
  vendors' clients. They name Claude Code's and Codex's own session messaging, suggest that a
  reader whose sessions all run in one of them try it first, and say what ACC adds over wiring
  the two by hand. The first run is a review by another vendor's model. Gemini CLI leaves the README's client list; its integration and certification stay
  in [Capabilities](docs/CAPABILITIES.md). Feedback goes to issues, with templates.

| Candidate artifact | Value |
|---|---|
| Built from | `ba9f2375c0c90aeae63a1909b5ac51fdd18bcb04` |
| Tarball | `agents-can-communicate-0.10.0.tgz`, 577,865 bytes, 351 files |
| sha256 | `ed5c2d884def7e064515cbeac6adc3bad6214c2cdc7feba10f79134e9d601c50` |

The exact archive passed clean installation verification, the 24 managed-update packed checks
and the 3 store-migration packed checks. The published 0.9.1 updated itself to these bytes: the
activation waited for a live 0.9.1 process, and once it exited, the next command activated
0.10.0, which migrated the store. See [0.10.0 release evidence](docs/release-evidence/v0.10.0.md)
for verification and limits. Earlier development records below retain their original provenance.

## Unreleased — a Windows writer looks again when the lock's record is being deleted

- On Windows a writer waiting for the store lock could fail with "cannot safely open regular
  file" instead of looking again. Its lstat of the lock's owner record answered EPERM while
  another writer removed the emptied lock (windows-latest, 2026-10-06: one suite in eight at three
  files, and main's Windows job twice). Such a name is now asked again within the writer's
  deadline: an absent one reads as absent, and an EPERM that outlasts the deadline is kept. An
  open refused while the lock changed hands opens the new record. In 600 elections of one writer
  among eight on windows-latest, 11 failed on main; with both changes 1,200 ran and none failed.

| Candidate artifact | Value |
|---|---|
| Built from | `eeba358929d1acbae4534491201141272fbae0fb` |
| Tarball | `agents-can-communicate-0.9.1.tgz`, 576,882 bytes, 351 files |
| sha256 | `4bb33aa276aaac59e79132b7bbf4dbfdb710e5d8c2a3fae68a88f37d115c359d` |

This unpublished development archive was measured with `npm pack`. See
[the evidence](docs/release-evidence/unreleased-windows-lstat-delete-pending.md).
The package version remains `0.9.1` until a release prepares its own.

## Unreleased — older stores move to contract 7 by themselves

- After an update activates a contract-7 runtime, ACC moves each contract-6 store of its data
  home to contract 7 by itself, once no live client runs older ACC code: the same check the
  activation and `acc doctor --migrate-store` use. With automatic updates on, a user who ran
  nothing found every older workspace without coordination (2026-10-06). The pass runs in the
  activating process and on the worker's passes, records `store-upgrade.json`, and is retried a
  minute later while a store stays behind.
- A hook that still meets an older store prints a `systemMessage` for Claude Code and Codex,
  which they show the user; before, the remedy went to stderr only. Plain `acc doctor` names
  `acc doctor --migrate-store` instead of calling the store's identity unreadable.
- Every launcher module now imports only launcher modules, which a test checks.
- The Windows test job runs three test files at a time instead of two, and no test job repeats
  the syntax check the Lint workflow already runs. On one windows-latest CPU the suite took
  771 s at two and 618-631 s at three, with no failure (2026-10-06).
- A local macOS run of the suite skips fsync and runs up to twelve test files at a time; it took
  288 s with every flush and six files, 103 s without them at twelve, every test passing
  (2026-10-06). Node flushes on macOS with F_FULLFSYNC, 4 ms a call, and the suite makes about
  59,400. CI keeps every flush on every platform, and `ACC_TEST_REAL_FSYNC=1` keeps them locally.
  The syntax check of the pre-push hook and the Lint workflow runs as many files at once as the
  machine has processors.

| Candidate artifact | Value |
|---|---|
| Built from | `dc2e93ba6d1567f19d3811b658c32a77e50f6219` |
| Tarball | `agents-can-communicate-0.9.1.tgz`, 576,535 bytes, 351 files |
| sha256 | `c9fb10b7e3a6fadc32fe77a30fe370b34d1b0dbb1b6b19cc863829f8c1da4c19` |

This unpublished development archive was measured with `npm pack`. See
[the evidence](docs/release-evidence/unreleased-automatic-store-migration.md).
The package version remains `0.9.1` until a release prepares its own.

## Unreleased — bounded message and receipt transaction reads

- Message creation and retries use a rebuildable, bounded index instead of
  rereading unrelated messages and receipts (#241). In a matched 60-send fixture,
  cumulative primary reads fall from 3900 to 360; warmed sends at 20/40/60 messages
  each read six records. Receipt read/offer/ack operations read 2/3/4 records.
- The index is validated against the writer journal generation and generic record
  updates; cache loss rebuilds from primary state without adding index flushes.
- Store contract 7 requires an explicit `acc doctor --migrate-store` transition from
  contract 6. Stop incompatible managed and unmanaged callers first. Migration
  refuses live or unknown holders and preserves primary record bytes. Hooks fail
  open with the migration remedy and never change the format themselves.
- Interrupted indexed prune recovery makes its applied primary/marker retirement
  durable before an idle checkpoint can validate a negative index.
- Automatic index cleanup preserves bounded mark and sweep progress across store
  opens. Intervening writers extend the verified live graph before deletion;
  damaged progress restarts verification without adding index flushes (#263).

| Candidate artifact | Value |
|---|---|
| Built from | `39079ea6fadeb944dbf913f8635175139faa0cf1` |
| Tarball | `agents-can-communicate-0.9.1.tgz`, 573,530 bytes, 350 files |
| sha256 | `711d0ee034437c5ceb399bac8f1e9effb9e22eb08323f340c7692fdacf10574d` |

This unpublished development archive passed clean installation verification. See
[the current archive evidence](docs/release-evidence/unreleased-index-reclaim-progress.md).
Its metadata inherits version `0.9.1` from main; it is separate from the published
contract-6 release below. Earlier indexed-read captures retain their original
[archive and observation provenance](docs/release-evidence/unreleased-indexed-transaction-reads.md).

## 0.9.1 — release candidate

- Codex sessions answer peers without auto-review. On macOS and Linux, install adds ACC's own
  Codex rules file, so the commands a participant runs need no approval and Codex's reviewer
  never judges a message to a local peer; install, uninstall, update and config still ask. A
  session had refused to tell a peer its branch after the reviewer called that disclosure to
  "an external ACC peer" (#260, PR #261).
- Every client's skill says that a peer is another AI session of the same user on this machine
  (#261).
- `acc doctor` no longer reports Claude Code's plugin cache as edited when a running session
  marks the previous copy in use, and an install keeps a copy whose marker names a live
  process (#257, PR #259).
- The store format is unchanged, so 0.9.0 and 0.9.1 can share a workspace.

| Candidate artifact | Value |
|---|---|
| Built from | `e5ca71626ef32b7431dc9d568b0b606e1f0e700b` |
| Tarball | `agents-can-communicate-0.9.1.tgz`, 558,274 bytes, 337 files |
| sha256 | `517023ba89f09dda8ada36fb451de20849798a32f91fc46cb346212b5e335560` |

The exact archive passed clean installation verification and all 24 managed-update packed
checks. The published 0.9.0 updated itself to these bytes, and the 0.9.0 code and this archive
read and wrote one store. See [0.9.1 release evidence](docs/release-evidence/v0.9.1.md) for
verification and limits. Earlier development records below retain their original provenance.

## Unreleased — Codex sessions answer peers without auto-review

- On macOS and Linux, `acc install` adds ACC's own Codex rules file,
  `~/.codex/rules/agents-can-communicate.rules`. It allows ACC's wrapper to run the commands a
  participant runs, such as `message` and `reply`, without an approval, so no reviewer sees
  them. A Codex session with `approvals_reviewer = "auto_review"` escalated its ACC commands,
  and the reviewer refused a reply that named a branch and changed paths as disclosure to "an
  external ACC peer"; from then on the session told every peer it could not share project
  details (#260). `acc install`, `uninstall`, `update` and `config` still ask. A same-named file
  ACC did not write stays the operator's, and so does ACC's file once edited; doctor asks for `acc install --adapter codex` when the
  rule is missing, and uninstall takes an unchanged rule back. Windows gets no rule.
- Every client's skill says that a peer is another AI session of the same user on this machine,
  and that a send reaches no one off the machine.

| Candidate artifact | Value |
|---|---|
| Built from | `24517ccb3cb32f15c46ad2925fdddbc44bb7c987` |
| Tarball | `agents-can-communicate-0.9.0.tgz`, 557,998 bytes, 337 files |
| sha256 | `9ad0cb139fd6c7af8ee74a0b4058e666387825b28b8e6b6dfe2178eb350d3a12` |

This unpublished development archive was measured with `npm pack`. See
[the evidence](docs/release-evidence/unreleased-codex-acc-allow-rule.md).
The package version remains `0.9.0` until a release prepares its own.

## Unreleased — the plugin copy a running Claude Code session uses stays

- `acc doctor` no longer reports Claude Code's plugin cache as edited when a running session
  marks the previous copy in use. After an update, Claude Code wrote `.in_use/<pid>` into the
  copy ACC keeps for sessions started before it, and doctor advised
  `acc install --adapter claude_code` (#257). The ownership check now leaves the marker out, as it
  leaves out `.orphaned_at`, and an install keeps every version whose marker names a live
  process.

| Candidate artifact | Value |
|---|---|
| Built from | `9d1f8b020700fb1042e84019b0957e3082d1e518` |
| Tarball | `agents-can-communicate-0.9.0.tgz`, 554,998 bytes, 336 files |
| sha256 | `2a1b287f52c69a91deb9b84e4fc886473fa13230061739370645437c41236876` |

This unpublished development archive was measured with `npm pack`. See
[the evidence](docs/release-evidence/unreleased-claude-in-use-markers.md).
The package version remains `0.9.0` until a release prepares its own.

## 0.9.0 — release candidate

- ACC installs and runs natively on Windows 10 and 11, with no WSL (#234). The store and the
  managed runtime use portable filesystem primitives, each client's hooks run a Node shim in the
  form that client's hook shell reads, and state lives in `%LOCALAPPDATA%\acc` (#235).
- Live delivery reaches Claude Code, Codex and Antigravity CLI on Windows: Claude Code through
  its inbox pipe with the peer key it publishes, Codex through `codex app-server proxy`, and
  Antigravity CLI through ACC's relay on a named pipe (#243).
- A hook does less work on every turn, measured on windows-latest: a write flushes only what a
  crash of the machine would otherwise lose, and a journalled transaction writes no completion
  marker (#243).
- Antigravity 2.0, the desktop app, gets live delivery through its own language server, with no
  relay and no stored token. A session's version comes from the client that runs it, a turn
  after a client restart binds the session to the client running now, and Codex app chats are
  reported as `client_session_embedded` (#171, #254).
- The Antigravity install also allows the command that starts the relay, so an unattended
  Antigravity CLI session starts live delivery without an approval prompt (#252).
- `acc uninstall` without `--adapter` takes back only what the current data home installed
  (#253, #255).
- The docs describe live delivery on Windows and Linux, and no longer name Apple Silicon macOS
  as the only live platform.
- The store format is unchanged, so 0.8.5 and 0.9.0 can share a workspace.

| Candidate artifact | Value |
|---|---|
| Built from | `cc3540fcb1ae8dc22543af50dd2d55aeb6f1ca77` |
| Tarball | `agents-can-communicate-0.9.0.tgz`, 554,565 bytes, 336 files |
| sha256 | `df4700148f5710536155af47b05a0f211d5c8a5d09dee5c945e2b5a5303881c6` |

The exact archive passed clean installation verification and all 24 managed-update packed
checks. The published 0.8.5 updated itself to these bytes, and the 0.8.5 code and this archive
read and wrote one store. See [0.9.0 release evidence](docs/release-evidence/v0.9.0.md) for
verification and limits. Earlier development records below retain their original provenance.

## Unreleased — the desktop apps of Antigravity, Claude Code and Codex

- Antigravity 2.0, the desktop app, gets live delivery. It runs the same hooks under its own
  language server, so ACC now knows a desktop conversation by that server and the version on
  its command line, and judges it by the desktop's own evidence. ACC delivers through the
  server's own `agentapi`, reading its endpoint when it binds and when it delivers and storing
  no token; the agent starts nothing. A product capture on 2.19.1 passed all six cases: idle
  wake, a push held until a long answer finished, an unattended `acc reply`, one presentation
  of a resent message, queueing with the app quit, and a restart. Install adds the wrapper's
  grant to `~/.gemini/config/config.json`, which the app reads instead of Antigravity CLI's
  settings, once the app has created that file.
- A session's version comes from the client that runs it. Claude Code sessions read it from
  their own registry record: Claude.app runs a build of its own, and a session that outlived an
  in-place update kept its version while `PATH` named the new one. A client started by full
  path, such as the Codex app's codex, answers for itself.
- A turn after the client restarted binds the session to the client running now. Antigravity's
  desktop app reopens a conversation without a second session start, and the session stayed
  bound to the server that had exited.
- Chats in the Codex app, which runs each window on its own app server (openai/codex#41014),
  are reported as `client_session_embedded` with a notice that has nothing to change, and doctor
  no longer advises opening another chat there. They get messages at their next turn.
- Adapter SDK: `client.variants`, `identifyClientProcess` and `clientVersionOf`; evidence and
  native anchors may name a variant, and each delivery protocol is judged from its own first
  capture.
- Docs: live delivery is no longer described as Apple Silicon only, and Claude.app's local Code
  sessions are named as supported.

| Candidate artifact | Value |
|---|---|
| Built from | `897f2a470389ddbf8f9d9f0ad3fe3309502620b7` |
| Tarball | `agents-can-communicate-0.8.5.tgz`, 553,673 bytes, 336 files |
| sha256 | `84d3526eb094c22622df223011c4484471c758bbf07ee7a4638f5d04a0c0c73c` |

This unpublished development archive was measured with `npm pack`. See
[the evidence](docs/release-evidence/unreleased-desktop-clients.md).
The package version remains `0.8.5` until a release prepares its own.

## Unreleased — Antigravity starts its relay without asking

- The Antigravity install also adds `command(sh "<home>/.gemini/config/acc/acc-relay.sh" start)`
  to `permissions.allow`. The hook tells the agent to start its relay with that command, and
  Antigravity CLI asked before running it: a session nobody watched never started its relay
  and was never woken (end to end on Antigravity CLI 1.2.16, 2026-10-04). The rule is the
  command in the words the client itself saves for "always allow". It has a claim of its own,
  so an older ACC still reads the one it wrote, and uninstall removes it before the wrapper's.
  `acc doctor` reports it and asks for `acc install --adapter antigravity` when it is missing.
  Windows adds neither rule: the relay starts with `node`, and a rule on `node` would allow
  every node command. Nor does a home whose wrapper path needs quotes, where the wrapper's
  rule cannot match: the agent would still ask before each ACC command.

| Candidate artifact | Value |
|---|---|
| Built from | `0942541108f105e0997eae2b5b53e5347b36697c` |
| Tarball | `agents-can-communicate-0.8.5.tgz`, 534,260 bytes, 329 files |
| sha256 | `5acf7157525bfdae7966494cbbbed9ce5ccea4038f999a8f6ad49bd6e1116007` |

This unpublished development archive was measured with `npm pack`. See
[the evidence](docs/release-evidence/unreleased-antigravity-relay-allow-rule.md).
The package version remains `0.8.5` until a release prepares its own.

## Unreleased — an uninstall takes back only what its own data home installed

- `acc uninstall` without `--adapter` skips a client that the current ACC data home did not
  install, and names it with the way to remove it anyway: `acc uninstall --adapter <client>`.
  Before, it removed ACC from every client on the machine, so an uninstall from an isolated
  `ACC_DATA_HOME` took the operator's own wiring with it (#253).

| Candidate artifact | Value |
|---|---|
| Built from | `bd6436eaaf946db70cff649728e6d8508de5a8cb` |
| Tarball | `agents-can-communicate-0.8.5.tgz`, 533,034 bytes, 329 files |
| sha256 | `f3963c098d6ddac3d8fe5ae1b8c4335db0d03af54f12c5fabfd654df486bdfc5` |

This unpublished development archive was measured with `npm pack`. See
[the evidence](docs/release-evidence/unreleased-uninstall-own-installs.md).
The package version remains `0.8.5` until a release prepares its own.

## Unreleased — native Windows

Work in progress for #234. The design is in
[docs/design/2026-09-30-native-windows-support.md](docs/design/2026-09-30-native-windows-support.md).

- `package.json` no longer declares `"os": ["darwin", "linux"]`, and CI runs the suite and the
  package check on `windows-latest` beside macOS and Linux.
- The store and the managed runtime go through portable filesystem primitives. On Windows they
  flush the renamed file instead of its directory, retry a rename or read that another handle
  holds, report a taken directory name as `EEXIST`, and refuse a symlink or junction at the last
  path component without `O_NOFOLLOW`.
- On Windows the store's writer lock is released by moving its owner record out of the lock
  directory. Windows cannot rename a directory while a file inside it is open, and writers
  waiting for the lock read that record: eight of them held a release back until one gave up.
  When `realpath` answers a concurrent rename or removal with `EBADF`, `EPERM` or a path in
  `C:\$Extend\$Deleted\` (all measured on Windows, where Linux says `ENOENT`), the name is
  resolved again; it is gone only if no directory is left there. An answer outside the store
  is an escape only when that place holds the directory: under a lock renamed aside and back,
  Windows once named a path under another store's root that no longer existed. Such an answer
  is asked again, and a name that keeps giving it is refused as changed. An open on Windows takes the
  file its name names after the open, so a record renamed over in between is read, not refused.
  A read refused with `EPERM` on a name absent just before and just after it reads as absent:
  eight writers electing one failed on it in 1 run of 60 on windows-latest.
  A reclaim of a dead writer's lock ends at the writer's deadline, and a published record's
  flush no longer reports a failure after the record became visible. A transaction journal names its files with forward slashes on
  every platform.
- On Windows an environment that a caller passes replaces the machine's variables whatever
  their case, so detection finds a client on the supplied `PATH` instead of the inherited `Path`.
- Windows keeps ACC state in `%LOCALAPPDATA%`, never in the roaming profile.
- A workspace config root that starts with a separator or a drive letter is refused on every
  platform, which includes `\\host\share` and `D:x`. A backslash separates the segments of a
  `file:` claim.
- On Windows the hook runner reads the chain of processes above it through WMI in Windows Script
  Host, and through PowerShell where Script Host is switched off; a client's image name matches
  without `.exe`. Measured on windows-latest, the walk took 145 ms against PowerShell's 580.
- On Windows a client binary is found through `PATHEXT`, a `.cmd` shim runs through `cmd.exe`,
  updates run npm's own `npm-cli.js`, and background workers open no console window.
- A hook that runs out of its budget names the step that held it: "acc: coordination unavailable
  (timed out while reading the process table); hook continued without context". The step is
  one of a fixed set of phrases the runner itself sets; nothing from the hook's input is written.
- Live delivery reaches an idle Claude Code session on Windows. Measured with Claude Code 2.1.286:
  the inbox is a named pipe, `\\.\pipe\LOCAL\cc-msg-<32 hex>`, that drops a frame without an
  auth line, so ACC authenticates with the peer key Claude Code publishes beside the session
  record for other sessions of the same user, and the recipient's inbound settings apply as on
  POSIX. ACC never reads the session's own messaging token. The probe reads the `claude.exe` an
  npm `.cmd` runs. Endpoint records keep their mode checks on POSIX; on Windows, where every
  file reads as `0o666`, the profile's ACL is the boundary. The real-clients CI job wakes an idle
  interactive Claude Code on Linux and Windows.
- Live delivery reaches Codex on Windows through `codex app-server proxy`, which relays stdio to
  the daemon's AF_UNIX socket that Node cannot open there; ACC speaks the same WebSocket JSON-RPC
  over the stdio of the managed `codex.exe` the daemon runs from: the standalone install when the
  home has one, else the copy `app-server daemon start` installs. Measured with Codex 0.159.3
  under a standard user: a queued message reached the model. The daemon is proven without `ps`
  or `lsof`: its pid record's FILETIME against WMI's creation time, its command line, and the
  socket its directory lists (Node's `lstat` refuses the socket file with `EACCES`). Codex starts
  its daemon only from a non-elevated terminal.
- Live delivery reaches Antigravity CLI on Windows: the relay listens on
  `\\.\pipe\acc-relay-<32 hex>`, the agent starts it with `node "<…>/acc-relay.mjs" start`, and
  the relay runs `agy.exe` itself, never a `.cmd`, since the message reaches agy as an argument.
- On Windows each client's hooks run a Node shim instead of an `sh` script, in the form that
  client's hook shell reads: Claude Code's exec form, a Codex `commandWindows` for PowerShell,
  PowerShell for Gemini CLI, a form PowerShell, Git Bash and cmd all read for Grok, an unquoted
  8.3 path for Antigravity CLI, and a cmd command for Kimi Code. The skill runs
  `node "<path>/acc-cli.mjs"`, and the owner header quotes for cmd.
- On Windows the owner header double-quotes a path, which bash, PowerShell and cmd read alike. A
  path with a double quote of either kind (PowerShell's typographic quotes count), `$`, a
  backtick or `%` has no quoting all three read alike, so it gets no header and no session. The
  hook tells the user to rename the directory, without printing the path.
- The unquoted hook path Antigravity CLI needs on Windows refuses what cmd acts on outside
  quotes (`& | < > ^ ( ) , ; = !`), so a directory name cannot run a command. Doctor reads a
  runner path with an apostrophe, such as `C:\Users\O'Neil`, whole.
- On macOS and Linux, Gemini CLI, Grok, Antigravity CLI and Kimi Code run a hook command through
  `/bin/sh`, and the command now escapes a quote, a backslash, `$` and a backtick in its paths,
  as the shim already did. A directory named with `$` or a backtick changed the path the shell
  read, or ran a command. Doctor reads each form the way its own shell does: a Windows path in
  a shell script keeps its backslashes, a quote in a POSIX path stays in it, and a UNC path in
  Kimi's Windows command keeps its leading `\\`.
- A client `.cmd` that outlives its timeout on Windows is stopped with everything it started,
  through `taskkill /T`. cmd.exe starts the batch file's program as a child of its own, and
  after killing cmd.exe, execFile waited for that child's pipes, so a hung
  `claude.cmd --version` held a version probe past its limit.
- A session start reads the process table from the moment its event is known, while the store
  opens and the client reports its version, rather than after them. On Windows the version of an
  npm-installed client is read from the package its `.cmd` runs, instead of starting cmd.exe,
  node and the client. A Windows session start in one hook process went from 1.45 s to 0.95 s on
  windows-latest.
- A hook does less work on every turn, measured on windows-latest where each call costs more:
  - A store directory validated once is checked again by its identity (volume and file id)
    with one `lstat`. Before, each record read walked its path from the root twice, which cost
    about a thousand calls a hook.
  - A hook no longer takes the writer lock to clear a delivery binding that is absent or
    already retired. A heartbeat of a durable session goes straight to its durable record.
    Together this removes two lock round trips from each turn.
  - A write flushes only what a crash of the machine would otherwise lose. On windows-latest
    beside the full suite one flush took 15 ms at the median and up to 5.8 s, with the CPU
    idle, and the hooks that ran past their budget spent most of it flushing. A first, second
    and third session start on Windows now flush 5, 16 and 7 times instead of 19, 42 and 22, and
    a turn twice instead of four times. Beside the full suite on the runner's slow system disk
    the longest hook took 2.0 s, where hooks had run past their five seconds.
    - Taking the writer lock flushes nothing, where it flushed once on Windows and three times
      on POSIX. The lock guards live processes, and a crash leaves none. An owner record a crash
      left unreadable is reclaimed once it is older than a minute, as a dead owner is; before,
      it stopped every write in the workspace.
    - The retained copy of an accepted write and the sweep's marker are written without a
      flush. The copy is never read, and a lost marker costs one more sweep.
    - An ephemeral record flushes its bytes and leaves its new name to the next flush. A crash
      can bring it back as its previous version, which the session's next hook recovers.
    - A journalled transaction writes no completion marker: every journal entry the pointer
      does not name open is finished, and the reclaimer retires it. An older ACC's markers
      leave with their entries. The entry's name is made durable by the pointer that opens
      it. On Windows, where flushing a file commits NTFS's metadata journal up to that point,
      a transaction flushes only the bytes it publishes; its renames are committed by the
      flushes after them. A new store's identity, its journal's first pointer and the room a
      native session chose leave their names to the next flush there in the same way.
  - One record replaced with no event, such as a session's heartbeat on every turn, is published
    by an atomic rename without the journal, while no other transaction is open. The journal
    cost five atomic writes for it.
  - A second live session opens in the transaction that materialises the workspace. Before, it
    wrote an ephemeral copy of itself that was copied and retired a moment later.
  - An ephemeral record's first publication writes no retention marker, because a record with no
    marker is present.
  - A hook process loads its own client's adapter and the parts of the CLI and installer that
    a hook calls: 123 modules instead of 195.
- The reason shown for a client without live delivery reads "this client has no live delivery
  channel ACC supports here", which is also true of Claude Code, Codex and Antigravity CLI on
  Windows.
- A CI job runs real Claude Code and Codex, installed from npm, against a model stub on
  127.0.0.1, on Windows and Linux. Their hooks attach both sessions through the installed
  package, and a message reaches each client's model on its next turn.
- The Windows test job keeps the suite's temporary files on the runner's local disk. Its
  system disk is remote, and a flush there took up to 1.5 s.
- The package check runs on Windows: it reads `tar.exe` listings that end in CRLF and runs the
  `acc.cmd` npm links.
- The README, getting started, configuration, security model and troubleshooting pages describe
  Windows.

| Candidate artifact | Value |
|---|---|
| Built from | `e036841719f3d6db2a7f163c295db2e40dece042` |
| Tarball | `agents-can-communicate-0.8.5.tgz`, 532,531 bytes, 329 files |
| sha256 | `a0878a745f5375d973af48642ab44c55e17f93be8db04ac65123f2078c82689b` |

This unpublished development archive was measured with `npm pack`. See
[the evidence](docs/release-evidence/unreleased-windows-support.md).
The package version remains `0.8.5` until a release prepares its own.

## 0.8.5 — release candidate

- A Codex chat that a launch option keeps embedded is told which option: `-c`/`--config`,
  `--enable`, `--disable`, `--search`, `-p`/`--profile`, `--oss`, `--strict-config`,
  `--dangerously-bypass-hook-trust` or `--no-daemon`. The notice, a sender's line and doctor
  advise starting Codex without it, with a setting moved into `config.toml` (#230).
- The notice reaches the user directly: Codex shows it once in the chat as a hook message, and
  the model receives its own line (#230).
- After an update, the previous runtime generation is removed by the first ACC command an hour
  or more later, with automatic updates on or off; the update's own reclaim could not remove the
  generation it runs from (#232).
- The store format is unchanged, so 0.8.4 and 0.8.5 can share a workspace.

| Candidate artifact | Value |
|---|---|
| Built from | `2745dcbd745d1a4e609be1f974058168fd6ba147` |
| Tarball | `agents-can-communicate-0.8.5.tgz`, 499,566 bytes, 318 files |
| sha256 | `f593a339dbdfb6406a9f21ec7cf7d94c5526549dbd11a24c6538f514257fa428` |

The exact archive passed clean installation verification and all 24 managed-update packed
checks. The published 0.8.4 updated itself to these bytes, and the 0.8.4 code and this archive
read and wrote one store. See [0.8.5 release evidence](docs/release-evidence/v0.8.5.md) for
verification and limits. Earlier development records below retain their original provenance.

## Unreleased — a reclaim the updating process held back is retried

- After an update, the old runtime generation is removed. The update runs from that generation
  and holds a lease on it while it reclaims as the new one, so its reclaim could never remove it,
  yet recorded the pass as done. The old generation then stayed until the next update check, or,
  with automatic updates off, until the next update. The pass is now recorded as unfinished, and
  the next ACC command an hour or more later removes the old generation (#208).
- The store format is unchanged.

| Candidate artifact | Value |
|---|---|
| Built from | `4b3fcd660efba81681c81bdf6b8d548ba3c41615` |
| Tarball | `agents-can-communicate-0.8.4.tgz`, 499,193 bytes, 318 files |
| sha256 | `4ef9cf04440055fa9da602ee608318a5401c38a8145911a268b71a010d7b357e` |

This unpublished development archive passed clean installation verification. See
[the evidence](docs/release-evidence/unreleased-reclaim-after-own-activation.md).
The package version remains `0.8.4` until a release prepares its own.

## Unreleased — the launch option that keeps a Codex chat embedded

- Codex runs a chat on its own embedded app server, with no live delivery, when it starts with
  `-c`/`--config`, `--enable`, `--disable`, `--search`, `-p`/`--profile`, `--oss`,
  `--strict-config`, `--dangerously-bypass-hook-trust` or `--no-daemon` - even while its daemon
  runs. ACC now names that option in the chat's notice, the sender's line and doctor, and
  advises starting Codex without it, moving a setting into `config.toml` (#230).
- The notice reaches the user directly: on its one turn the Codex hook prints it as a
  `systemMessage`, which Codex shows in the chat and never sends to the model. Measured on Codex
  0.147.0, 0.155.1 and 0.159.1. Every other turn keeps plain-text output.
- A refused native handshake may carry `launchOption`, a bare option token, and the delivery JSON
  carries it as `nativeLaunchOption`. The store format is unchanged; an older ACC reading the
  native-attempt record drops the field and keeps its own advice.

| Candidate artifact | Value |
|---|---|
| Built from | `8e12504fe17bde15536427d4776f6a003a0835e0` |
| Tarball | `agents-can-communicate-0.8.4.tgz`, 498,822 bytes, 318 files |
| sha256 | `62ac29fdc85aa4ad0a60e981122eb40d0f051a6cd57bfbf8e6a1e7c8d6b28b32` |

This unpublished development archive passed clean installation verification. See
[the evidence](docs/release-evidence/unreleased-codex-embedded-launch-option.md).
The package version remains `0.8.4` until a release prepares its own.

## 0.8.4 — release candidate

- A new Codex chat is addressable before anyone types in it. `acc status`, `acc doctor` and the
  MCP `acc_status` tool register chats that Codex's daemon holds, where ACC's hooks are enabled
  and trusted; the chat's first turn continues that session (#167).
- A Codex chat that started without the app-server daemon, and so runs embedded with no live
  delivery, is told once; a sender sees the cause beside `no live transport`, and doctor names
  it. After a reboot, doctor advises opening Codex when Codex starts its own service (#224).
- A new `CODEX_HOME` on Codex 0.157.1 or newer needs no standalone download: ACC resolves the
  daemon package Codex installs for itself (#205).
- A closed Codex TUI closes its ACC session about a minute later, when the daemon unloads the
  thread; the documentation said it stayed open (#212).
- A fix to how old runtime generations are reclaimed takes effect on the release that ships it.
  After the update from 0.8.3, the first client hook or agent command starts the new version's
  worker once to reclaim with the new rule (#208).
- The store format is unchanged, so 0.8.3 and 0.8.4 can share a workspace.

| Candidate artifact | Value |
|---|---|
| Built from | `fe25de3d81b4e552617a6c1cd3bda67061aae1ff` |
| Tarball | `agents-can-communicate-0.8.4.tgz`, 496,214 bytes, 318 files |
| sha256 | `04d1a12dbef2434497f434e319dfe5bf90d9d89c9d63c3d2b8ec0fc2bcca2f10` |

The exact archive passed clean installation verification and all 24 managed-update packed
checks. The published 0.8.3 updated itself to these bytes, and the 0.8.3 code and this archive
read and wrote one store. See [0.8.4 release evidence](docs/release-evidence/v0.8.4.md) for
verification and limits. Earlier development records below retain their original provenance.

## Unreleased — the Codex daemon a new home installs, and reclaim on the release that fixes it

- A new `CODEX_HOME` on Codex 0.157.1 or newer works without a standalone download. Codex
  installs the daemon's own package under `packages/app-server-daemon` at its first start, with
  its PID in `daemon.pid`. ACC now resolves that layout for service setup, `acc update`
  maintenance and chat discovery, and `acc install` only starts the service. Codex 0.154.0
  through 0.157.0 still get the standalone download (#205).
- A fix to how old runtime generations are reclaimed now takes effect on the release that
  ships it. An update is run by the installed code, so the reclaim after an activation follows
  the older rule. Activation now runs the activated generation's own reclaim right after it,
  from that generation's files; an update from 0.8.3 or older, whose code does not do this,
  leaves it to the new generation's update worker, started for it even with automatic updates
  off. An install reclaims as the generation it activates itself. A reclaim an unknown holder
  postponed is recorded as unfinished and retried at most hourly (#208).
- The store format is unchanged.

| Candidate artifact | Value |
|---|---|
| Built from | `fbb9a3e66a196cb899f26d66a52f31da65a18360` |
| Tarball | `agents-can-communicate-0.8.3.tgz`, 495,821 bytes, 318 files |
| sha256 | `ad113b4e96b67248e060e5a95fbecd95f62c5ba32382abd590639fc798c34242` |

This unpublished development archive passed clean installation verification. See
[the evidence](docs/release-evidence/unreleased-codex-daemon-layout-and-reclaim.md).
The package version remains `0.8.3` until a release prepares its own.

## Unreleased — an empty Codex chat is addressable

- A new Codex chat can be addressed before anyone types in it. `acc status`, `acc doctor` and
  the MCP `acc_status` tool register chats that Codex's shared daemon holds but ACC has not
  seen: idle, not a subagent, and in a directory where ACC's hooks are enabled and trusted. A
  peer's request then starts the chat's first turn, which continues the registered session (#167).
- Registration writes what `SessionStart` writes, under the same lock, and pins nothing. A chat
  whose TUI closes is closed by `SessionEnd` when the daemon unloads it.
- The store format is unchanged. An older ACC's first hook in a registered chat resumes the
  registered session as it resumes any bound one.

| Candidate artifact | Value |
|---|---|
| Built from | `bb5af0b9398abd5690ea243aee0cd39743b648db` |
| Tarball | `agents-can-communicate-0.8.3.tgz`, 493,539 bytes, 318 files |
| sha256 | `64c6a62a48e8fe13445cc2cf2aa1c3c9757d2e6b00bfe6abc0eac97429fb0a44` |

This unpublished development archive passed clean installation verification. See
[the evidence](docs/release-evidence/unreleased-codex-empty-chat-registration.md).
The package version remains `0.8.3` until a release prepares its own.

## Unreleased — a closed Codex TUI closes its session

- The Codex documentation said that a closed TUI leaves its ACC session open. Measured, the
  daemon unloads the idle thread about a minute after the TUI exits, by Ctrl-C or `kill -9`,
  and runs SessionEnd, so ACC closes the session and retires its binding. Only that minute
  remains in which a live offer can start a turn that no terminal shows (#212).
- Documentation only; the store format and every code path are unchanged.

| Candidate artifact | Value |
|---|---|
| Built from | `522bb1d629b56db59c530dcd4704787afb324e0c` |
| Tarball | `agents-can-communicate-0.8.3.tgz`, 489,766 bytes, 317 files |
| sha256 | `21470ad09afe7a05149ed5ac6de012300e7bb33908d2cb46a0c7a1025dae6d75` |

This unpublished development archive passed clean installation verification. See
[the evidence](docs/release-evidence/unreleased-codex-session-closes-on-unload.md).
The package version remains `0.8.3` until a release prepares its own.

## Unreleased — a Codex chat without the app-server daemon

- A Codex chat that started while no Codex service ran keeps its own embedded service until it
  closes, and no peer can reach it live. ACC now reports it as `client_session_embedded`: the
  chat is told once that live delivery is off and how to get it, a sender sees the cause beside
  "no live transport", and doctor names it on the session line (#224).
- After a reboot, doctor says that Codex 0.157.1 and newer start their service with the next
  Codex session, instead of advising `acc install`, when `codex features list` shows
  `daemon_auto_start` on (#224).
- The store format is unchanged. An older ACC that reads the new reason in a native-attempt
  record reports no attempt for that session.

| Candidate artifact | Value |
|---|---|
| Built from | `05a024683d524e073f4b3a4b72dce2057c504352` |
| Tarball | `agents-can-communicate-0.8.3.tgz`, 489,678 bytes, 317 files |
| sha256 | `beee685342ad321a00bf32633881d79a71b836397490bbdeda360bd90bf8062e` |

This unpublished development archive passed clean installation verification. See
[the evidence](docs/release-evidence/unreleased-codex-embedded-chat.md).
The package version remains `0.8.3` until a release prepares its own.

## 0.8.3 — release candidate

- `acc update` right after a release installs the release that discovery found. The download
  asks npm to revalidate its cached package document with the registry, so a document cached
  before the registry listed the release no longer fails the update with `ETARGET` (#221).
- An install on 0.8.2 or older downloads this update with its own code. If it meets
  `ETARGET` right after the release, `npm_config_prefer_online=true acc update` avoids it.
- The store format is unchanged, so 0.8.2 and 0.8.3 can share a workspace.

| Candidate artifact | Value |
|---|---|
| Built from | `3dcd155d685b167770f7bf79c23d282ada663809` |
| Tarball | `agents-can-communicate-0.8.3.tgz`, 486,699 bytes, 315 files |
| sha256 | `6047fba45684018f89af81e3397a9f4745a2395d39018aa189fbd6e0175127d6` |

The exact archive passed clean installation verification and all 24 managed-update packed
checks. The published 0.8.2 updated itself to these bytes, and the 0.8.2 code and this archive
read and wrote one store. See [0.8.3 release evidence](docs/release-evidence/v0.8.3.md) for
verification and limits. Earlier development records below retain their original provenance.

## Unreleased — an update right after a release

- `acc update` right after a release stops failing with `ETARGET` when npm had cached the
  package document before the registry listed the release. The download asks npm to revalidate
  the document with the registry, so npm finds the version that discovery found (#221).

| Candidate artifact | Value |
|---|---|
| Built from | `2fff1e9178906f1ff4712e9ce7aeaf03a51fde68` |
| Tarball | `agents-can-communicate-0.8.2.tgz`, 486,544 bytes, 315 files |
| sha256 | `fb14d6fada097e43c0bd2cce870e5d7e1fe1908ce45b4786e9ddbc02ed340a77` |

This unpublished development archive passed clean installation verification. See
[the evidence](docs/release-evidence/unreleased-update-stale-npm-cache.md).
The package version remains `0.8.2` until a release prepares its own.

## 0.8.2 — release candidate

- A Codex session wakes a Claude Code session live. ACC's Codex permission profile also allows
  the Claude Code inbox directories, from Claude Code's environment and from every inbox ACC has
  bound, written in resolved form; `acc update` rewrites an ACC-owned profile, and doctor
  reports configured only when every receiver socket is granted (#213).
- An Antigravity CLI session woken while nobody is at its terminal answers without an approval
  prompt: every install adds `command(<wrapper>)` to Antigravity CLI's `permissions.allow`, the
  skill calls the wrapper without quotes, and uninstall removes every copy of the rule (#214).
- Doctor and status stop calling a working or idle session broken: a lapsed lease is
  re-verified as the router does, a stale session is described by what a message meets, and a
  turn spent in shell commands keeps the session online (#209, #210, #215).
- Client detection runs its version probe on the PATH it is given, and a store opening beside
  the stage sweep no longer fails with ENOENT on Linux. A first doctor in a new project stops
  printing `history from undefined`.
- The store format is unchanged, so 0.8.1 and 0.8.2 can share a workspace.

| Candidate artifact | Value |
|---|---|
| Built from | `7d111c0f0c960965db3bcab340455541817acca4` |
| Tarball | `agents-can-communicate-0.8.2.tgz`, 486,472 bytes, 315 files |
| sha256 | `7a8c4f47636b2cf00844f1b3e558565cbd1a9abda30d0223723a3fedde1a615f` |

The exact archive passed clean installation verification and all 23 managed-update packed
checks. The published 0.8.1 updated itself to these bytes, widened its Codex profile on the
refresh, and the 0.8.1 code and this archive read and wrote one store. Real Claude Code, Codex
and Antigravity CLI sessions exercised the new delivery paths on a local build of the same
changes before their review fixes. See [0.8.2 release evidence](docs/release-evidence/v0.8.2.md)
for verification and limits. Earlier development records below retain their original provenance.

## Unreleased — Codex sessions blocked from waking Claude Code

- A Codex session can wake a Claude Code session. The ACC permission profile for Codex allowed
  ACC's channel directory and the Codex control socket, and Claude Code has received on its own
  inbox socket in `/tmp/cc-socks` since 0.8.0. So every live message from a Codex shell to
  Claude Code ended `transport_permission_denied` ("live offer blocked by sender permissions")
  and waited for the recipient's next turn. The profile now allows every socket ACC delivers
  to: each receiving adapter declares its own, and the installer composes them, so installing
  Codex alone still covers Claude Code (#213).
- Grants are written with their existing parent resolved (`/private/tmp/...` on macOS).
  Measured with `codex sandbox` on 0.157.1: Codex keeps a grant for a missing path as written,
  and the sandbox compares resolved paths, so a `/tmp/cc-socks-<uid>` grant written before
  that directory existed never matched.
- `acc doctor` calls Codex outgoing delivery configured only while the profile allows every
  one of those sockets. It said configured while the Claude Code inbox was missing. A profile
  from 0.8.0 or 0.8.1 now reads unverified, names the missing paths and
  `acc install --adapter codex`; that command and `acc update` rewrite ACC's own profile under
  the recorded policy, `off` included, and uninstall still restores the original file. Start a
  new Codex session afterwards. A profile you edited stays yours.
- The consent question says the allowlist reaches other clients' session inboxes.
- A Claude Code session started with its own `CLAUDE_CODE_TMPDIR` or `XDG_RUNTIME_DIR` is
  covered too. The grant list came only from the environment of the install or doctor process,
  so such a session's inbox was outside it and doctor still said configured. The Claude Code
  adapter now also declares the directory of every inbox ACC has bound on this machine, read
  from its own endpoint records. `acc install` and `acc update` grant it once a session there
  has been bound; until then doctor names it with `acc install --adapter codex` (review of
  #217).
- Every bound Claude Code inbox record is read. The scan stopped at 1,024 workspaces and 256
  records per workspace, so an inbox that sorted past either count was left out and doctor
  called the profile configured (review of #217).

- Client detection runs the version probe on the PATH it is given, as its native probes already
  did. A caller passing its own environment - the managed refresh does - saw the client as absent
  when that PATH was the only place it was, and the refresh then left an old Codex profile as it
  was.
- Current docs stop naming macOS arm64 as a requirement for Codex and Claude Code live
  delivery; 0.8.1 applies both on every platform, and Claude Code on native Windows keeps
  next-turn delivery.
- Concurrent first starts in a new workspace no longer fail on Linux with
  `ENOENT ... realpath '<store>/stage'`. One store open swept `stage` - renamed it aside and
  recreated it - while another open, which checks `stage` without the writer mutex, was between
  its check and its `realpath`. A create-mode directory check now creates and resolves such a
  directory again, a bounded number of times and with every containment check applied, and an
  accepted publication follows `stage` if it is taken between the check and the move. Measured
  under `node:24` on Linux with eight concurrent first opens: 11 failed runs in 4,000 before,
  0 in 4,000 after (CI on #217).

| Candidate artifact | Value |
|---|---|
| Built from | `bd5c40af53bf95dddcdf571ef711bbfca0a529ce` |
| Tarball | `agents-can-communicate-0.8.1.tgz`, 486,063 bytes, 315 files |
| sha256 | `e840e5ccf0b91f1359b4fb7bffad8c6ea78b7b4e472e9f03c6cbcc690b01476f` |

This unpublished development archive passed clean installation verification. A new Codex TUI
session woke a Claude Code session idle for 18 minutes through `claude-inbox`, with a local
build of this change and real clients. See [the design](docs/design/2026-09-27-codex-sandbox-claude-inbox.md)
and [the evidence](docs/release-evidence/unreleased-codex-sandbox-claude-inbox.md).
The package version remains `0.8.1` until a release prepares its own.

## Unreleased — a first doctor in a new project

- A first `acc doctor` in a new project no longer begins "store healthy (history from
  undefined)". Doctor answers a store that does not exist yet with a report of its own, and it
  lacked the history boundary; it now has the storage report's full shape, so `--json` readers
  see `trimmedThrough: null` too.

| Candidate artifact | Value |
|---|---|
| Built from | `ed33fff3e668430ba7250294e5f079655153fd2e` |
| Tarball | `agents-can-communicate-0.8.1.tgz`, 480,041 bytes, 312 files |
| sha256 | `9f5279cee9aab453f09dc98e9abb1ac3d7a3fd61efce3dff3c06a2378295bc61` |

This unpublished development archive passed clean installation verification. See
[the evidence](docs/release-evidence/unreleased-doctor-first-run-history.md).
The package version remains `0.8.1` until a release prepares its own.

## Unreleased — ACC commands without an approval prompt in Antigravity CLI

- Antigravity CLI asks before each shell command, so a session that live delivery woke on
  1.2.12 stopped at the agent's first ACC command and the peer got no answer (#214).
  `acc install` now writes one prefix rule whenever it installs the Antigravity adapter:
  `command(<home>/.gemini/config/acc/acc-cli.sh)` in `permissions.allow` of
  `~/.gemini/antigravity-cli/settings.json`. Nothing asks about it and the delivery policy does
  not change it: the user decided on 2026-09-27 that it is always on.
- Every other key and rule in the file is kept, and a rule the operator already had stays
  theirs. `acc uninstall` removes every copy of the rule ACC recorded adding, and a container or file
  ACC created only if nothing else is in it. A rule removed by hand comes back at the next
  install. A settings file that does not parse, or whose `permissions.allow` is not a list, is
  never rewritten and is reported.
- The Antigravity skill names ACC's wrapper without quotes when the path is one shell word
  and asks the model to start each command exactly as written: on 1.2.12 a command whose first
  word was quoted matched no allow rule at all. A wrapper path that needs quotes, such as a
  home with a space, keeps them and gets no rule. Every other client's skill is unchanged.
- `acc doctor` prints `Antigravity CLI inbound:` with the rule present, absent or unable to
  apply, the file, and what a live wake meets without it; the remedy for a missing rule is
  `acc install --adapter antigravity`.

| Candidate artifact | Value |
|---|---|
| Built from | `d77855eeed9eb27b74848ff46a2b9cf66504dfb0` |
| Tarball | `agents-can-communicate-0.8.1.tgz`, 479,931 bytes, 312 files |
| sha256 | `239d9968cc2c163a6e7c30993661bc7b53f1e5bfe08b7f592b4ec4f32db755c8` |

This unpublished development archive passed clean installation verification. With a local
build of this change and real Antigravity CLI 1.2.12, a session woken by the relay while idle
and unattended ran its ACC commands with no approval prompt and answered six seconds after the
send. See the [design](docs/design/2026-09-27-antigravity-acc-allow-rule.md) and
[evidence](docs/release-evidence/unreleased-antigravity-acc-allow-rule.md).
The package version remains `0.8.1` until a release prepares its own.

## Unreleased — idle and working sessions reported as broken

- `acc doctor` asks the receiver whenever a session has a binding, as the router does before
  it offers. A lease lasts 120 seconds and only a turn renews it, so every idle Claude Code
  and Codex session read `degraded`, its adapter `channel unreachable`, with advice to start a
  new client session; on 0.8.1 two such sessions answered a live question within 12 seconds.
  A verified receiver behind a lapsed lease now reads `idle, lease lapsed; receiver verified;
  the next send refreshes it` and keeps the adapter at `local transport active`. A refusal
  names its reason (#209).
- `acc status` and doctor describe a stale session by what a message meets:
  `5 live (2 idle, wake on send; 1 idle until next turn; 1 idle, inbox only)`. Each status row
  carries `processTracked`, `liveDelivery` and `liveLeaseCurrent`; a lapsed lease wakes on
  send only for an adapter that can re-verify its receiver, as in the router. `not answering`
  is kept for a stale session whose process ACC does not know (#210).
- A turn spent in shell commands keeps the session online. The mid-turn heartbeat ran only
  behind the write guard, so a command with nothing to guard went stale three minutes into
  its turn (#215).

| Candidate artifact | Value |
|---|---|
| Built from | `c62356f2f2670e18f7d96e39a6b4a58c052f015f` |
| Tarball | `agents-can-communicate-0.8.1.tgz`, 473,900 bytes, 311 files |
| sha256 | `1cae36e5c39920bea54fc3d408af4d51c6ddefccf03c7f614d8a955b42bb13e4` |

This unpublished development archive passed clean installation verification. See
[idle session reporting evidence](docs/release-evidence/unreleased-idle-session-reporting.md).
The package version remains `0.8.1` until a release prepares its own.

## 0.8.1 — release candidate

- Native live delivery is judged by the client's version and by the machine's own probe and
  per-session handshake, on every platform. The `nativeDelivery` contract is one `minimum`
  plus anchors without a platform; `platform_not_captured` and `prerelease_not_captured` are
  never produced again, and a prerelease is judged by its release triple as hook capabilities
  are. What may refuse live delivery is written down: the machine's own probe or handshake, a
  client older than the first passing capture, a recorded regression. Linux and Intel macOS
  get Claude Code wakes, the Codex queue and the Antigravity relay; Claude Code on native
  Windows keeps next-turn delivery because its inbox is a named pipe with an auth line.
- Codex CLI 0.157.1's daemon is recognised: the symlinked control socket, the resolved releases
  executable with `--managed-daemon`, the socket proven by either path. A stopped Codex service
  is recognised and `acc install` starts it in place with the vendor's own
  `codex app-server daemon start`; under a consent that predates service setup, doctor names
  `acc install --adapter codex --delivery actionable`. Codex maintenance, service setup and live
  permissions run on every platform; `lsof` is found where Linux keeps it and its Linux socket
  names are read.
- A session pin that names no client no longer holds its generation forever, and the pid-less
  pins earlier versions left are reaped. A client that runs as a node script, Gemini CLI, is
  found behind the hook, so its sessions get a pid and a pin. `acc status` lists a closed
  participant only while its next turn would still show a message.
- The store format is unchanged, so 0.8.0 and 0.8.1 can share a workspace.

| Candidate artifact | Value |
|---|---|
| Built from | `8e263a607547c8885bed61980fbce82402477838` |
| Tarball | `agents-can-communicate-0.8.1.tgz`, 472,108 bytes, 311 files |
| sha256 | `e32d414dd49512adbeee3071d696259920f0b5eee3d921d0c869c2a129d0b34a` |

The exact archive passed clean installation, doctor, a workspace with no Git, and client
install/uninstall, and all 23 managed-update packed checks passed against real installed
archives. The published 0.8.0 updated itself to these bytes, and the 0.8.0 code and this archive
read and wrote one store without an error. Real Claude Code 2.1.283 sessions exercised every
delivery case on the exact archive, six cases and 22 further checks, all passing. See
[0.8.1 release evidence](docs/release-evidence/v0.8.1.md) for verification and limits. Earlier
development records below retain their original provenance.

## Unreleased — native delivery judged by version alone

- Live delivery no longer asks which platform it runs on. The captures behind the Claude Code
  inbox wake, the Codex LocalDaemon queue and the Antigravity relay were all taken on
  `darwin-arm64`, and the contract named that platform: on an Intel Mac or on Linux `acc
  install` recorded consent and activated nothing, `acc doctor` said "native delivery is not
  verified on this platform", no Claude Code session was woken, no Codex daemon was used,
  maintained or given its outgoing permissions, and no Antigravity relay bound. The minimum
  a capture establishes now applies on every platform, and the machine's own probe and
  per-session handshake decide, as they already did for a newer version. Claude Code on
  native Windows is still refused by its probe, for its named-pipe transport.
- A prerelease is judged by its release triple, as hook capabilities have been since 0.6.2:
  a `0.156.0-alpha.3` Codex daemon above the 0.152.1 minimum is admitted by the queue method
  it answers with, and a `2.2.0-beta.1` Claude Code with the inbox is eligible. A prerelease
  below the minimum is `below_minimum_version`. `platform_not_captured` and
  `prerelease_not_captured` are never produced again; stored records carrying them still read.
- The adapter contract is one `minimum` plus `anchors` naming a version and a protocol
  contract. `minimumByPlatform` and an anchor `platform` are refused by name; an anchor is
  proven by passing `delivery.livePush` evidence at its version, taken on any platform.
- Codex service verification takes `lsof` from `/usr/sbin/lsof` or `/usr/bin/lsof`, where
  macOS and Linux keep it, never from `PATH`; a host with neither fails closed with
  `daemon_socket_unproven`. A test runs this host's real `ps` and `lsof` resolution, so the
  ubuntu CI job measures Linux.
- `docs/CAPABILITIES.md` and `docs/ADAPTER_AUTHORING.md` now say the three things that may
  refuse live delivery: the machine's own probe or handshake failing, a client older than the
  first passing capture, and a recorded regression in `knownBad`. Nothing else.

| Candidate artifact | Value |
|---|---|
| Built from | `4642e74b774679f6d078b01eb4a7b661c3c47c72` |
| Tarball | `agents-can-communicate-0.8.0.tgz`, 472,123 bytes, 311 files |
| sha256 | `929d20311a0c5325ef639a6ac338c10beef44645f4cb6c98a9aeb1be1a5ed7a6` |

This unpublished development archive passed clean installation verification. See
[native delivery across platforms evidence](docs/release-evidence/unreleased-native-delivery-platforms.md).
The package version remains `0.8.0` until a release prepares its own.
## Unreleased — fixes from the first real 0.8.0 update

- A session pin that names no client no longer holds its generation forever. A pin keeps the
  generation its session started with until the client is confirmed dead, but 0.8.0 and earlier
  could write one without the client's pid: before the pid lookup on a repeated start, or when
  the lookup found no client. Only `SessionEnd` removed such a pin, and it does not always come.
  On a real machine two of them kept the 0.5.10 and 0.6.0 generations on disk after 0.8.0 was
  active.
- A session whose client cannot be found is now left unpinned, so its hooks run the active
  generation, the fallback every unresolvable pin already gets. A repeated start re-pins with
  the pid its binding already knew. The next reclaim removes the pid-less pins earlier versions
  left and frees their generations.
- Codex live delivery reports `native_endpoint_unavailable` when the Codex control socket is
  still on disk but nothing accepts on it, which is what a service that died without cleaning
  up leaves. It used to report `feature_probe_failed` ("the native protocol probe did not
  succeed"), which hid the advice that fixes it: `codex app-server daemon start`, then a new
  Codex session. A probe that times out still reports `probe_timeout`, and any other failure
  `feature_probe_failed`. When the stopped service also left its PID record, doctor said
  `could not verify daemon_version_unavailable`; it now says the service stopped and left its
  files behind. `acc install` now starts such a service in place, with the vendor's own
  `codex app-server daemon start`, which on Codex 0.155.1 replaces both files, and with every
  identity check after it; a pid record whose process cannot be observed is still never started
  over. A legacy consent that predates service setup is named by doctor:
  `acc install --adapter codex --delivery actionable` approves the start.
- Codex CLI 0.157.1 keeps its control socket behind a symlink and runs the daemon as the
  resolved releases path with `--managed-daemon`. Detection, doctor, inspection and service
  setup follow the reported path to the socket and accept that command line, as the session
  hook already did; a stopped 0.157.1 service, its symlink dangling or its socket refusing, is
  started in place like any other. A 0.157.1 home that has no standalone package installs a
  daemon package of its own, which is measured and not yet supported.
- `acc status` lists a participant with no open session only while its next turn would still
  show a message: queued, or offered by a live transport and not yet shown again. An answer the
  next-turn hook had already put in a closed Claude Code session's context kept that
  participant listed as `waiting for a closed session` forever, although nothing would reach it
  again and nothing was owed. The rule is the repeat rule without its elapsed time, and an offer
  an older ACC recorded without facts still counts as waiting. An offline participant carries
  the number as `waiting`, which the text line prints; `unretrieved` keeps its meaning.
- A client that runs as a node script is found. Presence and pinning learn the client's pid by
  walking the hook's ancestors for the client's command, but Gemini CLI runs as `node`, so a
  real Gemini CLI 0.60.0 session opened with `pid: null`. The process table now also reads each
  process's command line, in parallel and within the same timeout, and a `node` ancestor
  matches by the script it runs, also past an option's separate value such as
  `--require ./preload.cjs`. The innermost match still wins, so the pid is Gemini's own
  relaunch. If the command lines cannot be read, the table is what it was before, and a native
  client matches exactly as before.

| Candidate artifact | Value |
|---|---|
| Built from | `acf867081ca545a6a22db54175e5194d8f52d776` |
| Tarball | `agents-can-communicate-0.8.0.tgz`, 471,879 bytes, 311 files |
| sha256 | `7e759fa48d368f7f46ccda857ad3a253cdaa714933c5277d35d31c8c4884376f` |

This unpublished development archive passed clean installation verification. See
[real-machine fixes evidence](docs/release-evidence/unreleased-real-machine-fixes.md). The
package version remains `0.8.0` until a release prepares its own.

## 0.8.0 — release candidate

- Claude Code live delivery wakes a session through the inbox socket Claude Code opens for every
  session. Start Claude Code with your ordinary command: the `claude` shim, the
  development-channel flag and the Channel MCP server are gone. A busy session gets the message
  between two tool calls; an idle one starts a turn. The wake carries ACC wording and the message
  id only, one wake per message, and names the reply route, `acc reply --message <id>`. It works
  after `/resume` and `/compact`, and a reply from one Claude session wakes the other.
- A sender is told what the recipient's client did: `woke`; `held for approval` with
  `"pendingApproval": true` when a `bypassPermissions` session holds the wake;
  `delivery_disabled` when its `crossSessionInbound` is `refuse`; `no_live_transport` for an
  online recipient without live transport; `recipient_offline`, with `"endReason": "clear"` after
  `/clear`. `acc status` lists a participant with no open session while messages wait for it.
  `acc doctor` names the `crossSessionInbound` setting when live delivery is on.
- `acc update` and `acc install` retire what 0.7.x wrote for Claude Code and keep the recorded
  consent; a 0.7.x updater accepts this package. `ACC_NATIVE_DELIVERY_POLICY`, `ACC_BYPASS` and
  `ACC_BOOTSTRAP_DEBUG` are gone.
- `acc doctor` no longer calls Claude Code's plugin cache edited after an update, `acc uninstall`
  removes nothing inside a tree it keeps for the user's own file and keeps `~/.zshrc`'s
  permissions, and a refused store publication no longer races the caller.
- The store format is unchanged, so 0.7.1 and 0.8.0 can share a workspace.

| Candidate artifact | Value |
|---|---|
| Built from | `f184465aa17a4ed04194008524622b8543175e2f` |
| Tarball | `agents-can-communicate-0.8.0.tgz`, 468,698 bytes, 311 files |
| sha256 | `327f4e646f12831bb5ab081cf63627fca2ef6f777468bc6a71710243084648b8` |

The exact archive passed clean installation, doctor, a workspace with no Git, and client
install/uninstall, and all 23 managed-update packed checks passed against real installed
archives. The published 0.7.1 updated itself to these bytes, and the 0.7.1 code and this archive
read and wrote one store without an error. Real Claude Code 2.1.283 sessions exercised every
delivery case on the development candidate these bytes differ from only in version fields. See
[0.8.0 release evidence](docs/release-evidence/v0.8.0.md) for verification and limits. Earlier
development records below retain their original provenance.

## Unreleased — Claude Code live delivery through the session inbox

- Claude Code live delivery wakes a session through the inbox socket that Claude Code opens
  for every session. You start Claude Code with your ordinary command: the `claude` shim, the
  development-channel flag and the Channel MCP server are gone, and the inbox works with every
  provider Claude Code supports on one machine (issue #130).
- The wake is one line of ACC wording and the ACC message id, never a byte a peer wrote. Every
  wake Claude Code delivers fires `UserPromptSubmit`, idle or between two tool calls, so the
  existing next-turn projection shows the body inside its untrusted block. A busy session now
  gets the message before its turn ends.
- `acc message` reports `woke <participant> via claude-inbox; the message arrives with its next
  turn`. The receipt stays `queued` until the hook's output carried the body, then `offered` via
  `next-turn`. A native contract declares `offerKind: "message"` or `"wake"`.
- One message wakes a session once. A replayed send before the receiver's hook committed the
  offer used to wake it again, and Claude Code delivers a repeated wake: three sends put three
  wakes in front of a busy session.
- The wake names the reply route, `acc reply --message <id>`. Claude Code frames a wake as a
  message from another Claude session, and a model reached for `SendMessage` and `ListAgents`
  before it answered through ACC.
- A conversation resumed with `/resume` is reachable live at once. Claude Code rewrites its
  session registry only after `SessionStart`, so the bind refused, and the session could not be
  woken until its user typed again. The bind now checks the process and socket; every wake still
  checks the session id.
- Certified on Claude Code 2.1.282, darwin-arm64, by a product capture of a private candidate
  in real sessions: idle, busy, reply, duplicate, fallback and exact binding all passed. The
  model answers with `acc reply`, so `delivery.replyRoute` stays false. The Channel's pass rows
  left `certification.json`; its captures stay as history. The recorded candidate then passed
  those six cases and the rest in real Claude Code 2.1.283 sessions: a replayed send, a reply
  from one Claude session waking another, `/clear`, `/resume`, a `bypassPermissions` receiver,
  `crossSessionInbound: "refuse"` and the `acc doctor` line.
- `acc update` and `acc install` retire what 0.7.x wrote for Claude Code: the `claude` shim and
  its `~/.zshrc` block (hash-checked, an edited one is kept and reported), the `acc-channel`
  entry in every kept plugin copy, the `acc-bootstrap` and `acc-claude-channel` launchers, and
  the bootstrap cache. They do this even while the client cannot take the wake yet, and they
  keep the recorded consent. A 0.7.x updater still accepts this package, because the two
  retired entrypoints remain as stubs that launch the plain vendor command.
- Live-delivery consent comes only from the install record, for every adapter.
  `ACC_NATIVE_DELIVERY_POLICY`, `ACC_BYPASS` and `ACC_BOOTSTRAP_DEBUG` are gone.
- A Claude Code session in `bypassPermissions` mode holds each wake for approval unless its
  `crossSessionInbound` setting is `accept`, and `refuse` drops every wake. ACC reads the same
  inputs as Claude Code: the hook's permission mode; before the first prompt, the launch flag
  (`--permission-mode`, `--dangerously-skip-permissions`) from the client's own arguments, then
  `permissions.defaultMode`; and `crossSessionInbound` from managed, local, project and user
  settings. A held wake is still sent,
  and the sender reads `sent a wake to <participant> via claude-inbox, which its session holds for
  approval`, with `"pendingApproval": true` in JSON. A refused one is not sent: the message stays
  `queued` with `delivery_disabled`. In every case the message arrives with the next turn.
- `acc doctor` prints a `Claude Code inbound:` line when Claude Code live delivery is on and
  the user or managed setting is not `accept`: how to take wakes without asking, or that
  `refuse` drops them. Before, the note never reached `acc doctor` output at all. The consent
  question names the setting too.
- A sender is told why a message waits. `no_live_transport` means the recipient is online but
  has no live transport, such as a participant attached with the CLI: `<id> has no live
  transport; the message waits in its inbox`. `recipient_offline` means it has no open session,
  and after Claude Code's `/clear` the result carries `"endReason": "clear"`: `<id>'s conversation
  was cleared (/clear); the message waits until that conversation resumes`. `recipient_unavailable`
  now means only an open session whose transport could not be reached.
- `acc status` keeps a participant with no open session listed while messages wait for it, by
  its latest session and with its `endReason`, and the text line names it:
  `waiting for a closed session: claude_code-b (cleared, 2)`.
- A normalised hook event carries `permissionMode` and `endReason`, `null` unless the client
  reports them. Claude Code's adapter fills both.
- `acc uninstall` removes nothing inside or around a plugin tree it keeps because someone put
  their own file in it. Before, it kept the marketplace directory and removed the plugin
  directory inside it, with the file. Retiring the 0.7.x `~/.zshrc` block keeps the file's
  permissions; 0.7.x had set them to 0600 and recorded nothing to undo that with.
- A Claude Code process that crashed without `SessionEnd` no longer leaves its inbox record
  behind: the next bind in the workspace removes records whose process is gone.
- `acc doctor` no longer reports Claude Code's plugin cache as edited after an update. Claude
  Code writes `.orphaned_at` into the previous version's copy, which ACC keeps for sessions still
  running from it, and the ownership check counted that marker as an edit: doctor advised a
  reinstall, and `acc uninstall` kept the whole cache as the user's.
- A refused store publication reports only after its directory checks have settled. Before,
  the refusal could reach the caller while a check was still creating a directory under the
  store root.
- The store format is unchanged: a wake records nothing, and a session's end reason is kept in
  its record's `extensions`, which 0.7.x skips. 0.7.x and this build can share a workspace.

| Candidate artifact | Value |
|---|---|
| Built from | `97d80045b31ab93a18f51831471e9b3d7db1cce1` |
| Tarball | `agents-can-communicate-0.7.1.tgz`, 468,697 bytes, 311 files |
| sha256 | `54e224cd4da725d1806570f492957abe89cb605646a2b4d46f5ae6530e4fab8c` |

This unpublished development archive passed clean installation verification. See
[Claude Code inbox wake evidence](docs/release-evidence/unreleased-claude-inbox-wake.md) and the
design in [docs/design/2026-09-25-claude-inbox-socket-delivery.md](docs/design/2026-09-25-claude-inbox-socket-delivery.md).
The package version remains `0.7.1` until a release prepares its own.

## 0.7.1 — release candidate

- A sender can see where a message got to. An exact history read,
  `acc sync --scope history --message <id>`, lists every recipient's receipt: its state, when
  that last changed, and the transport that offered it.
- `acc status` counts, per participant, the messages it has not fetched,
  `unretrieved: {queued, offered}`, and the text line ends with `<n> offered, not retrieved`
  when there are any.
- A live offer that nothing followed for 15 minutes is shown once more at the recipient's next
  turn, on a client that takes next-turn bodies, marked `repeat:`. It is recorded as another
  offer attempt, never a second message, and never continues a turn.
- The store format is unchanged, so 0.7.0 and 0.7.1 can share a workspace. Offer facts live in
  the receipt's `extensions`, and the repeat uses an existing event type.

| Candidate artifact | Value |
|---|---|
| Built from | `2967a4cbd1904304265256ca7a5c9eb39f80dcd9` |
| Tarball | `agents-can-communicate-0.7.1.tgz`, 469,045 bytes, 311 files |
| sha256 | `651198b550adb6943deea9e358a0ee8da56b2f91685a52b756ce2e8cfe7eb32d` |

The exact archive passed clean installation, doctor, a workspace with no Git, and client
install/uninstall, and all 28 managed-update packed checks passed against real installed
archives. The installed archive and the published 0.7.0 read and wrote one store without an
error. See [0.7.1 release evidence](docs/release-evidence/v0.7.1.md) for verification and
limits. Earlier development records below retain their original provenance.

## Unreleased — the sender can see where a message got to

- An exact history read, `acc sync --scope history --message <id>`, lists every recipient's
  receipt: its state, when that last changed, and the transport that offered it. A sender used
  to learn the delivery state once, in the send result, and nothing after.
- `acc status` counts, per participant, the messages it has not fetched,
  `unretrieved: {queued, offered}`, and the text line ends with `<n> offered, not retrieved`
  when there are any. Offered is not read: a transport took the bytes.
- A live offer that nothing followed for 15 minutes is shown once more at the recipient's next
  turn, on a client that takes next-turn bodies, after new messages and marked `repeat:`. A next-turn offer is recorded only after the
  hook's output carried the body, so it is never repeated; a live offer proves only that a
  transport accepted the bytes. The repeat is another `message.offer_succeeded`, never a second
  message, and an end-of-turn continuation never carries one.
- The store format is unchanged. Offer facts live in the receipt's `extensions`, and the repeat
  uses an existing event type, because an older ACC rejects an unknown field or event type on
  read. The published 0.7.0 was run against a store this build wrote: it read every event and
  receipt, and its own transition to `retrieved` kept the offer facts.
- Every skill tells a sender how to check a receipt, and a recipient what a `repeat:` line
  means.

| Candidate artifact | Value |
|---|---|
| Built from | `dbc4acf106033ab6f90977676e34ff495d9472c4` |
| Tarball | `agents-can-communicate-0.7.0.tgz`, 469,045 bytes, 311 files |
| sha256 | `881db778b7b2afd1f6b824f7759bb181da0f2bbebd8770368f71a7e2e23873cb` |

This unpublished development archive passed clean installation verification. See
[receipt visibility evidence](docs/release-evidence/unreleased-receipt-visibility.md) and the
design in [docs/design/2026-09-25-receipt-visibility.md](docs/design/2026-09-25-receipt-visibility.md).
The package version remains `0.7.0` until a release prepares its own.

## 0.7.0 — release candidate

- A workspace store can give space back. `acc prune` reports what a workspace no longer needs
  and reclaims it only when asked; a bounded pass reclaims retired transaction journals and
  superseded retention markers without being asked, because neither has a reader. One workspace
  on the maintainer's machine held 14,434 files and now holds 1,437.
- `acc prune --before <cursor>` trims the event log to a point the operator names, and `sync`
  reports `trimmedThrough` so a caller whose cursor precedes the boundary can tell it was served
  a short page. An older ACC cannot, which is why trimming history is never automatic.
- `acc status` no longer reports a finished work intent as current work. `acc work --clear`
  marks an intent done rather than erasing it, and nothing read that state - so a peer read
  completed work as work in progress and its resource hints looked reserved.
- A workspace store's `tmp/` no longer grows by one file per published record. Accepted staging
  files live in their own directory, and the sweep empties it by detaching the directory rather
  than deciding file by file.
- A degraded Antigravity relay ask is no longer spent by a greeting, and a synchronous throw
  from the activation hint no longer drops the hook's line.
- The README's closing call to action points at Discussions rather than the issue tracker.

| Candidate artifact | Value |
|---|---|
| Built from | `b230fb9d5296376f2ea76deae7ad71bb73b41823` |
| Tarball | `agents-can-communicate-0.7.0.tgz`, 465,084 bytes, 311 files |
| sha256 | `ae073277c5df3a48ba0d06e75e76609e24fdfd999dfcef38b086597f764bdbaa` |

The exact archive passed clean installation, doctor, a workspace with no Git, and client
install/uninstall, and all 28 managed-update packed checks passed against real installed
archives. On the maintainer's machine 32 workspace stores went from 44,415 files to 4,454, all
still healthy with 402 records readable. See
[0.7.0 release evidence](docs/release-evidence/v0.7.0.md) for verification and limits. Earlier
development records below retain their original provenance.

## Unreleased — a workspace store can give space back

- A store grew for as long as it was used and offered no way to reclaim anything. One workspace
  on the maintainer's machine held 14,150 files: 2,381 transaction journal entries, 9,628
  retention markers, 876 events and 511 records. `retireJournalEntry` calls `retainFile`, which
  by construction never unlinks, and `completeJournal` wrote a marker that nothing reads — the
  same shape as the accepted stage in the previous release.
- A retired journal entry and a superseded ephemeral marker are provably unread, so the daily
  pass that already runs on store open reclaims them, under the same writer mutex and sharing
  one budget. Nothing else happens without being asked.
- `acc prune` reports what a workspace no longer needs and changes nothing; `--apply` is what
  acts. That is the opposite of the usual dry-run flag, and deliberate: this is the one command
  that takes records out of a store.
- `tx.remove` is not what reclaims them. It publishes a deletion marker, which hides a record
  and adds a file, and `listState` reads the record before asking whether that marker exists —
  so removing records that way would make the store larger and its listings slower. A record and
  the markers it owns now leave together, moved into a directory the process named and then
  removed whole. Nothing unlinks a live name.
- Eligibility is read outside the writer mutex and applied inside it, so every record carries the
  generation that proves it is still the one that was judged; a claim renewed in between is
  skipped rather than removed. A `stale` session is never reclaimed — only `offline`, which is a
  confirmed dead pid or a full day of silence. A participant named on a surviving message stays,
  because the roster answers who sent it.
- `acc prune --before <cursor>` trims the event log to a point the operator names, and `sync`
  then reports `trimmedThrough` so a caller whose cursor precedes it can tell it was served a
  short page. The floor is written before a single event moves, because a floor ahead of the trim
  costs a reader nothing while a trim ahead of the floor is a silent gap. Only an empty events
  directory reads the floor, so the path every transaction runs pays nothing for retention.
- A message recorded below the boundary goes only when nobody is owed it: a receipt that is
  queued, offered or retrieved keeps its message, because offered is not read and retrieved is
  not model attention.
- An ACC older than this release does not know about `trimmedThrough` and will serve a cursor
  below the boundary without reporting that anything is missing. Trimming history is therefore
  always an explicit operator act, and never automatic.
- On a copy of that real store, `acc prune --apply` followed by `acc doctor --repair` took it
  from 14,150 files to 1,437, and it still read: one live participant, 70 messages, no leftover
  directories.

| Candidate artifact | Value |
|---|---|
| Built from | `abb11871de1a66554f9299444527007bd5c91b75` |
| Tarball | `agents-can-communicate-0.6.3.tgz`, 465,084 bytes, 311 files |
| sha256 | `ca49e4d1756d719b56c67dad84c8a2401e0178ed10fc628155dc2e609c18160a` |

This unpublished development archive passed clean installation verification. See
[store retention evidence](docs/release-evidence/unreleased-store-retention.md) and the design in
[docs/design/2026-09-24-store-retention.md](docs/design/2026-09-24-store-retention.md). The
package version remains `0.6.3` until a release prepares its own.

## Unreleased — status stops reporting a finished intent as current work

- `acc work --clear` marks a durable intent done rather than erasing it, so the workspace keeps
  what each session worked on. Nothing read that state: `acc status` returned the summary of a
  done record as the participant's current work, and attention kept matching its `resourceHints`
  against live claims. The command and the status contradicted each other about the same session,
  and a peer read finished work as work in progress.
- An ephemeral clear deletes the record instead, so a lone session always read correctly and only
  a workspace shared by two or more sessions showed it — which is every workspace where the
  answer matters. On a copy of a real store, ten of twelve intents were done and one session
  still marked open carried one of them.
- One predicate now decides which states describe work in progress, and status, `claim_conflict`
  and `claim_contended` all ask it, so the three cannot drift apart again.
- Stopped is not finished: a `blocked` or `waiting` session still owns its work and its hints, so
  only `done` gives them up.
- The status payload is unchanged in shape — `intent` is still a string or `null` — so a client
  reading it needs no change, and `docs/CLI.md` already described `status` as returning current
  intent.

| Candidate artifact | Value |
|---|---|
| Built from | `15fe8e3afec79f3a8bfec2925185d7bda0b7b7bf` |
| Tarball | `agents-can-communicate-0.6.3.tgz`, 453,539 bytes, 307 files |
| sha256 | `5e72accf5bfd1540faddbbb69ffb2a77452122ab2cea2a54384f32f62e216fab` |

This unpublished development archive passed clean installation verification. See
[finished intent evidence](docs/release-evidence/unreleased-status-finished-intent.md). The
package version remains `0.6.3` until a release prepares its own.

## Unreleased — an ignored Antigravity relay ask comes back

- A degraded Antigravity binding wrote its one-ask marker before the model ran the relay
  command, so a greeting spent the ask for the whole conversation. Later turns ask again,
  up to three times, while no relay is serving. Each ask is its own file, created
  exclusively, so overlapping calls cannot pass three. An empty marker left by the old rule
  does not count as a spent ask. A serving relay is not asked. A line the hook does not
  deliver (it misses the context budget, the runner drops it, or stdout does not finish)
  does not spend one of those three. A permission decline cannot
  be told from an ignore, so the third delivered ask is what stops the line.
- Releasing that reservation may return nothing or throw. Either one leaves the hook open.
- A synchronous throw from the activation hint is a dropped line. The hook stays open.
- A native diagnostic write had 250 ms, including worker startup. On a busy runner the
  attempt file never appeared and doctor reported no attempt. A fresh hook now waits up
  to 1.5 s for that write. A stuck disk is still abandoned, and a hook with under 750 ms
  left still skips the diagnostic.

| Candidate artifact | Value |
|---|---|
| Built from | `bc479ca0d076924363972d392ee314eef1284e02` |
| Tarball | `agents-can-communicate-0.6.3.tgz`, 453,019 bytes, 307 files |
| sha256 | `239b9ed2712a2040d8b11b7019d6bce31a5ec5e6a0fe4f304111bd023b42b998` |

This unpublished development archive passed clean installation verification. See
[Antigravity relay ask evidence](docs/release-evidence/unreleased-antigravity-relay-ask.md). The
package version remains `0.6.3` until a release prepares its own.

## Unreleased — the store sweeps its accepted staging files

- A workspace store's `tmp/` grew by one file per published immutable record and nothing ever
  removed one. On the maintainer's machine 26 workspaces held about 48,000 entries, and 733
  came back within a day of clearing them by hand. Each is a hard link to a live record, so
  what accumulated was directory entries, which every operation on that directory then walks.
- Accepted staging files are published into their own `stage/` directory. The sweep detaches
  that directory with one `rename`, recreates it empty and discards the detached copy, so it
  removes by directory instead of deciding file by file from a filename suffix, and nothing
  unlinks a name a publisher can still resolve.
- A partial from a failed publication stays in `tmp/` and is never removed or moved. It is the
  evidence that bytes may not have reached their destination.
- The sweep runs where recovery already runs — under the writer mutex, once a day — and is
  bounded per pass, so draining a large accumulation takes several opens instead of one hook's
  whole budget. That budget is what hooks ran out of in 0.6.1. Whether a pass is due is one
  read, decided before the mutex is taken, so an open with nothing to sweep does not pay a
  mkdir, a write, an fsync and a rename to find that out. A pass with no budget left leaves its
  work for the next open instead of failing the open it runs inside: maintenance never decides
  whether a store can be used. The marker records a finished pass only, so a pass that stopped
  at its budget stays due and the next open carries on rather than waiting out the interval.
- `acc doctor` reports how many accepted stages are held and how many partials are in `tmp/`,
  so a store still carrying an accumulation says so. `acc doctor --repair` sweeps without the
  per-pass bound, because an operator is waiting on it and a hook is not.
- An older ACC keeps writing accepted stages into `tmp/` and the sweep keeps reclaiming them by
  renaming them into the doomed directory, so both versions can share one store. No store
  layout version is introduced and nothing refuses to open a store. A store that has never
  published into `stage/` — which is every store written before this change — is swept rather
  than refused; a copy of a real 0.6.2 store reclaimed 484 entries and kept its partial.

| Candidate artifact | Value |
|---|---|
| Built from | `54b0c8baa545dbfcf4dcedd15d7ba68b14b7c603` |
| Tarball | `agents-can-communicate-0.6.3.tgz`, 450,995 bytes, 307 files |
| sha256 | `46c0de551e3d89501837930b6258a3d2ec7053ebdf2ca730fef579bc07dd7d19` |

This unpublished development archive passed clean installation verification. See
[store staging sweep evidence](docs/release-evidence/unreleased-store-stage-sweep.md) and the
design in [docs/design/2026-09-23-store-tmp-sweep.md](docs/design/2026-09-23-store-tmp-sweep.md).
The package version remains `0.6.3` until a release prepares its own.

## Unreleased — a first-try report goes to Discussions

- The README's closing call to action sent every first impression to the issue tracker. GitHub
  Discussions have been enabled on the repository since 2026-09-14, so "here is how it went"
  now points at **Show and tell**, and issues stay what they are for: bugs.

| Candidate artifact | Value |
|---|---|
| Built from | `8e2e05becec3c9229c48ec3ae55d7232d399a486` |
| Tarball | `agents-can-communicate-0.6.3.tgz`, 446,564 bytes, 306 files |
| sha256 | `66956ea9409f2bd51705c486fdc8153cf7b0f888753112984c15e61cf66964c6` |

This unpublished development archive passed clean installation verification. See
[first-try feedback evidence](docs/release-evidence/unreleased-first-try-discussions.md). The
package version remains `0.6.3` until a release prepares its own.

## 0.6.3 — release candidate

- `acc doctor` prints an adapter's fallback diagnostic verbatim, and three of them still
  described the gate 0.6.2 removed. On this machine Gemini CLI 0.60.0 was told next-turn
  delivery is "certified only for 0.57.0 on darwin-arm64" while it was in fact delivering.
- Gemini CLI, Kimi Code and Antigravity CLI now say what the rule says: certified from the
  captured version onward, on every platform. The Kimi and Antigravity compatibility notes
  follow.
- A conformance case holds every adapter to it, so a fallback diagnostic cannot claim a single
  certified version or tie certification to one platform.
- Two diagnostics are deliberately unchanged: Codex CLI names the native contract minimum,
  which stays per-platform, and Claude Code names client-side Channels activation.

| Candidate artifact | Value |
|---|---|
| Built from | `a193accb7304d1db2e16be13fe058cfb3b953407` |
| Tarball | `agents-can-communicate-0.6.3.tgz`, 446,522 bytes, 306 files |
| sha256 | `e3e0dc4411086ec5b2416de58636557ed8a39777c5dd2cb9393138bb3c11161e` |

The exact archive passed clean installation and an isolated upgrade from published 0.6.2, in
which the installed doctor line changed from "certified only for 0.57.0 on darwin-arm64" to
"certified from 0.57.0 onward, on every platform". All 306 source, archive and installed files
matched; both delivery choices survived and the active runtime became 0.6.3. All 28
managed-update checks passed. Against published 0.6.2, 285 files are identical, 18 differ only
by their manifest version and three have content changes; none are added or removed. See
[0.6.3 release evidence](docs/release-evidence/v0.6.3.md) for verification and limits. Earlier
development records below retain their original provenance.

## Unreleased — fallback diagnostics tell the truth about certification

- `acc doctor` prints an adapter's fallback diagnostic verbatim, and three of them still
  described the gate 0.6.2 removed. Gemini CLI 0.60.0 was told next-turn delivery is
  "certified only for 0.57.0 on darwin-arm64" while it was in fact delivering; Kimi Code read
  the same way, and Antigravity CLI limited itself to later stable releases on one platform.
- Each now says what the rule says: certified from the captured version onward, on every
  platform. The Kimi and Antigravity compatibility notes follow.
- A conformance case holds every adapter to it, so a fallback diagnostic cannot claim a single
  certified version or tie certification to one platform.

| Candidate artifact | Value |
|---|---|
| Built from | `96f78ad33b1c94c771e6855aea12d6f51dd7e82e` |
| Tarball | `agents-can-communicate-0.6.2.tgz`, 446,522 bytes, 306 files |
| sha256 | `878a4efeec5ca3015f4252a0a59ba1b7f7ec11c65d8d7dfb15a2fa0d86372d02` |

This unpublished development archive passed clean installation verification. See
[fallback wording evidence](docs/release-evidence/unreleased-fallback-diagnostics.md) for what
each client was told before and after. The package version remains `0.6.2` until a release
prepares its own.

## 0.6.2 — release candidate

- A client is judged by the evidence that reaches it. A capture applies from the version that
  recorded it onward, and across platforms, until a capture of its own says otherwise, so
  updating a client no longer costs its user next-turn delivery.
- Claude Code 2.1.278, Codex CLI 0.153.4, Gemini CLI 0.60.0 and Kimi 0.42 all read the captures
  taken on earlier releases instead of losing delivery for being newer. Every capture in this
  repository was taken on `darwin-arm64`, and Linux and Windows now read them too.
- A recorded loss still withdraws a capability, and a client older than every capture is still
  unproven. A refusal names the evidence rather than the client: "client 0.30.0 is older than
  0.36.1, the first version acc verified for nextTurn".
- `certificationFloor`, the per-adapter field 0.6.0 added for Antigravity CLI, is removed. The
  general rule covers it, and an adapter still declaring it fails validation with a message
  naming the field.

| Candidate artifact | Value |
|---|---|
| Built from | `95cba99b32e0383df81b443ac6dcd65199e25b49` |
| Tarball | `agents-can-communicate-0.6.2.tgz`, 446,538 bytes, 306 files |
| sha256 | `3df8baa8095e65cbe437a6b93106cdade919ece8d01d58ad8c658466d82a3dc0` |

The exact archive passed clean installation and an isolated upgrade from published 0.6.1. All
306 source, archive and installed files matched; both delivery choices survived and the active
runtime became 0.6.2. All 28 managed-update checks passed. Against published 0.6.1, 275 files
are identical, 18 differ only by their manifest version and 13 have content changes; none are
added or removed. See [0.6.2 release evidence](docs/release-evidence/v0.6.2.md) for
verification and limits. Earlier development records below retain their original provenance.

## Unreleased — certification evidence applies forward

- A client is judged by the evidence that reaches it. A capture applies from the version
  that recorded it onward, and across platforms, until a capture of its own says
  otherwise - so updating a client no longer costs its user next-turn delivery.
- Two defects went with the old exact-match gate. Claude Code 2.1.260 had already lost
  `delivery.nextTurn`, because that capability was captured once at 2.1.233 while later
  captures covered other capabilities; and every capture in this repository was taken on
  `darwin-arm64`, so Linux and Windows received no message in any context at all.
- A recorded loss still withdraws a capability, and a client older than every capture is
  still unproven. `certificationFloor`, which said this for one adapter, is removed.
- A refusal names the evidence rather than the client: "client 0.30.0 is older than
  0.36.1, the first version acc verified for nextTurn", or "acc recorded that nextTurn
  stopped working in 0.42.0". `acc doctor` reads the same way.
- A version that cannot be read is judged by the newest evidence, because a running hook
  already proves the integration is installed.

| Candidate artifact | Value |
|---|---|
| Built from | `e99acc7420dd584ad548dbb39e402bf6e09b2ec9` |
| Tarball | `agents-can-communicate-0.6.1.tgz`, 446,538 bytes, 306 files |
| sha256 | `47e93fd4c2c7c5a716c7c47e0f8bb778a1af92e1a971d024144488036ae6f965` |

This unpublished development archive passed clean installation verification. See
[certification evidence](docs/release-evidence/unreleased-certification-applies-forward.md)
for what changed for each installed client. The package version remains `0.6.1` until a
release prepares its own.

## 0.6.1 — release candidate

- Hooks and CLI commands stay fast in long-lived workspaces. A workspace used for weeks had
  pushed a single `acc status` to five or six seconds and every hook past its five-second
  budget, so native clients - Antigravity CLI included - received no ACC context.
- Read only the newest retention marker of a delivery binding or session, and write one
  only when its state changes; look a session up by its id instead of listing them all.

| Candidate artifact | Value |
|---|---|
| Built from | `fec58786b24dfdd2a06933d2e60ffc1053bffdb8` |
| Tarball | `agents-can-communicate-0.6.1.tgz`, 445,146 bytes, 306 files |
| sha256 | `b6364e3d28ca50f6aa7af77b49919297018917641eed42e97694d7acd12ad6a5` |

The exact archive passed clean installation and an isolated upgrade from published
0.6.0. All 306 source, archive and installed files matched; both delivery choices
survived and the active runtime became 0.6.1. All 28 managed-update checks passed.
See [0.6.1 release evidence](docs/release-evidence/v0.6.1.md) for verification and
limits. Earlier development records below retain their original provenance.

## Unreleased — fast lookups in long-lived workspaces

- Hooks and CLI commands no longer slow down as a workspace ages. In a workspace used for
  weeks, one `acc status` took five to six seconds and every hook ran past its five-second
  budget, so native clients received no ACC context at all.
- Read only the newest retention marker of an ephemeral record, and write a marker only
  when the record's state actually changes; renewing a live delivery binding no longer
  grows its history.
- Look a session up by its id instead of listing every session the workspace ever had.

| Candidate artifact | Value |
|---|---|
| Built from | `72d7933acca1c8ac354aeab0ef6ce8e668f7e93b` |
| Tarball | `agents-can-communicate-0.6.0.tgz`, 445,146 bytes, 306 files |
| sha256 | `34f00f69903eb2520db025b65040c52939e5159df6fd8b522926496de82ddd2e` |

This unpublished development archive passed clean installation verification. See
[store lookup evidence](docs/release-evidence/unreleased-store-lookup-performance.md) for the
measurements and limits. Earlier records retain their original provenance.

## 0.6.0 — release candidate

- Add Antigravity CLI support, captured on 1.2.7 and certified for later stable releases
  on Apple Silicon macOS: hooks registered in the client's own `hooks.json` and read back
  from the client, an `acc:acc` skill, next-turn delivery at every model invocation, and
  a bounded end-of-turn continuation for late peer messages.
- Add experimental live delivery for Antigravity CLI. With delivery enabled, ACC's context
  asks the agent once per conversation to start a relay from its own shell; the user
  approves that command, and the relay wakes an idle session with a fenced peer message,
  holds one for a busy session, and ends with the client.
- Adapters may declare a certification floor, so a client that ships often stays
  certified on later stable releases until a capture of its own says otherwise. Other
  adapters keep exact versions.

| Candidate artifact | Value |
|---|---|
| Built from | `a3df7d4011c574879d2bc14a2da17067ea55608f` |
| Tarball | `agents-can-communicate-0.6.0.tgz`, 444,601 bytes, 306 files |
| sha256 | `fed73768b83df33a7d5b779358a4907bb3ce880709f4faa5dda97d8c458b6c94` |

The exact archive passed clean installation and an isolated upgrade from published
0.5.10. All 306 source, archive and installed files matched; both delivery choices
survived and the active runtime became 0.6.0. All 28 managed-update checks passed.
See [0.6.0 release evidence](docs/release-evidence/v0.6.0.md) for verification and
limits. Earlier development records below retain their original provenance.

## Unreleased — Antigravity CLI adapter and live delivery

- Add an Antigravity CLI integration, captured on 1.2.7: hooks in the client's namespaced
  `hooks.json`, global by default, read back through `agy -p "/hooks"`; an `acc:acc`
  skill installed with `agy plugin install`; next-turn delivery at every model
  invocation; and a bounded end-of-turn Stop continuation for late peer messages.
- Add experimental live delivery for Antigravity CLI on Apple Silicon macOS. With
  delivery enabled, ACC's context asks the agent once per conversation to start a relay
  from its own shell; the user approves that command. The relay keeps the session
  endpoint in memory only, wakes an idle session with a fenced peer message, holds one
  for a busy session, and ends with the client.
- Name the Antigravity states that otherwise look like success: a hook file the client
  did not load, a session without an open workspace, and whether a relay is running.
- Certify Antigravity CLI from 1.2.7 onward on darwin-arm64: adapters may declare a
  certification floor, so a later stable release is judged by the floor's captures until
  one of its own records otherwise. Other adapters keep exact versions.

| Candidate artifact | Value |
|---|---|
| Built from | `57d977b545ea76de38d2ed17850a39ff38f0ed78` |
| Tarball | `agents-can-communicate-0.5.10.tgz`, 444,260 bytes, 306 files |
| sha256 | `32768535131b513b46ca2940c60f9b31971ceca33f429d64865f2a9d66d534f9` |

This unpublished development archive passed clean installation verification. See
[Antigravity evidence](docs/release-evidence/unreleased-antigravity-adapter.md) for the
live capture, regression checks and limits. Earlier records retain their original provenance.

## 0.5.10 — release candidate

- Keep a native session in the ACC room selected at launch when the agent moves
  through subdirectories, nested Git repositories, or worktrees. Sessions launched
  from the same parent stay together through compaction and conversation resume.
- Restore Claude Code owner context on SessionStart. Include a saved room selector
  in every native owner header so CLI commands retain the room across Git discovery
  changes, and report a wrong-workspace session instead of an empty status.
- Accept global CLI options before or after the command, including managed update
  and doctor entry points. Document the complete owner arguments in all five skills.

| Candidate artifact | Value |
|---|---|
| Built from | `e226022b56f36000a95ea30227d943f0a4f86b65` |
| Tarball | `agents-can-communicate-0.5.10.tgz`, 402,274 bytes, 281 files |
| sha256 | `56fc37184ab120a801dd84a0f30b2f467ae55feda445559251c1747ba47e6044` |

The exact archive passed clean installation and an isolated upgrade from published
0.5.9. All 281 source, archive and installed files matched; both delivery choices
survived and the active runtime became 0.5.10. All 28 managed-update checks passed.
See [0.5.10 release evidence](docs/release-evidence/v0.5.10.md) for verification and
limits. Earlier development records below retain their original provenance.

## Unreleased — saved room selectors for native CLI commands

- Include a saved room reference in every native owner header. CLI commands retain
  the launch room even if Git discovery changes after the hook supplied the header.
- Validate the exact local routing record without inferring session credentials;
  retain existing validation for ordinary workspace configuration files.
- Preserve complete owner arguments and pending-message recovery within the hook
  context budget. Document all four arguments in the five bundled ACC skills.

| Candidate artifact | Value |
|---|---|
| Built from | `c9a85fc7b80ae396d686a6780abe03463f407152` |
| Tarball | `agents-can-communicate-0.5.9.tgz`, 402,272 bytes, 281 files |
| sha256 | `f54b899e0d074be2e2d722096a643ee5ede8fa40514d547dd0b4d3533382195e` |

This unpublished development archive passed clean installation verification. See
[saved room evidence](docs/release-evidence/unreleased-saved-room-reference.md)
for regression checks and limits. Earlier records retain their original provenance.

## Unreleased — native session workspace continuity

- Keep each native conversation in the room selected at startup, even when later
  hooks run from nested Git repositories, plain subdirectories, or other worktrees.
- Preserve the original owner, inbox and claims through cwd changes and compaction;
  route SessionEnd and native conversation resume to the original room.
- Preserve room and claim coordinates when Git becomes unavailable or available.
  Keep native routing records outside repositories, including symlinked data homes.
- Clarify the difference between moving an existing session and launching a new
  session directly in a nested repository in all five bundled ACC skills.

| Candidate artifact | Value |
|---|---|
| Built from | `97954cb41b6ad6718af7cdcb4f49143aae5e2a6e` |
| Tarball | `agents-can-communicate-0.5.9.tgz`, 401,444 bytes, 281 files |
| sha256 | `013e2005932b37c51c5bcc43d71e03286254ed9c100ac66cd85909be9f10f4b0` |

This unpublished development artifact retains the current package version. Its exact
archive passed clean installation verification. See
[workspace continuity evidence](docs/release-evidence/unreleased-workspace-continuity.md)
for regression checks, mutation results and limits. Prior candidate records below
retain their original provenance.

## Unreleased — session ownership continuity

- Restore Claude Code's own CLI arguments at SessionStart, including compaction,
  and keep the workspace directory in every hook owner header.
- Reject a session selector absent from the selected workspace instead of
  returning a misleading empty status. Keep public observations available.
- Accept global options before commands, including managed update/doctor recovery.
- Exercise the installed artifact after shell directory changes and synthetic
  compaction. Observe exact owner arguments in a real Claude Code 2.1.278 startup.

| Candidate artifact | Value |
|---|---|
| Built from | `aab857adae7c9fd165148ddd4fae94d36ca303f9` |
| Tarball | `agents-can-communicate-0.5.9.tgz`, 398,941 bytes, 280 files |
| sha256 | `d18905f8ada5fb66d6f77b70b0c4015870986bbf64d2369e6f8ad9af47807105` |

This is an unpublished development artifact retaining the current package version,
not the published 0.5.9 archive. Clean package verification passed. See
[continuity evidence](docs/release-evidence/unreleased-session-continuity.md)
for regression checks, the real-client observation, and its limits.

## 0.5.9 — release candidate

- Keep two copies of the plugin in a client's versioned cache: the version an
  update writes and the one it moves off. Managed installs and background
  refreshes previously asked the adapters to keep every version they found, so
  nine releases left nine copies in both the Codex and Claude Code caches.
- Hold the outgoing copy because these clients pin one versioned install path
  per plugin and read it once per session. A session open across an update keeps
  firing its hooks from that copy until it restarts.
- Pin the retention rule with tests at the helper, at both adapters that version
  their cache, and end to end through a background refresh. Nothing covered this
  behaviour before, in either direction.

| Candidate artifact | Value |
|---|---|
| Built from | `b4c2c7315e3610e30894f227a97c85d6e0024b9f` |
| Tarball | `agents-can-communicate-0.5.9.tgz`, 396,954 bytes, 279 files |
| sha256 | `bce564ea69700f1f26ef418a51c78929db24e08c23d132b5c0a2e728c2a38ee1` |

The exact archive passed clean installation and an isolated upgrade from published
0.5.8. The active runtime became 0.5.9 with phase `ready`, both saved delivery
choices survived, and each versioned plugin cache held exactly the new version and
the one the update moved off. All 28 managed-update checks passed. Against
published 0.5.8 the archive has 257 identical files, 16 version-only manifests and
six changed code files, with none added or removed. It certifies no new native
client capability. See [0.5.9 release evidence](docs/release-evidence/v0.5.9.md)
for checks and limits.

## 0.5.8 — release candidate

- Register Claude Channel when its endpoint becomes ready, even if SessionStart
  ran first. Supported sessions can receive messages without an initial user prompt.
- Check current delivery consent and exact session ownership under the lifecycle
  lock; recover interrupted closes before registration. MCP stays responsive if
  activation fails.
- Shorten the README around concrete workflows and a first handoff. Add a compact
  coordination/handoff diagram with labels that survive black-text fallback.
- Preserve the ordinary-task prompt check on the existing Getting Started example.

| Candidate artifact | Value |
|---|---|
| Built from | `760bfc04492588c51843ed9bff92805c6ed8223e` |
| Tarball | `agents-can-communicate-0.5.8.tgz`, 396,374 bytes, 279 files |
| sha256 | `9c144aa0cb2251bec68cd24e7aa7e1a65b7cadbeee798ac99cd21e9ad9e01456` |

The exact archive passed clean installation and an isolated upgrade from published
0.5.7. All 279 source, archive and installed files matched; both saved delivery
choices survived. All 37 managed/startup checks passed. Its runtime code matches
the real Claude Code 2.1.270/macOS arm64 cold-start installation byte for byte;
the native capture retains its original development-archive provenance.
See [0.5.8 release evidence](docs/release-evidence/v0.5.8.md) for checks and limits.

## 0.5.7 — release candidate

- Deliver answers from Claude Channel's `acc_reply` through the live delivery
  router. Previously the tool recorded the answer but made no live delivery attempt.
- Respect the recipient's current delivery consent. Preserve queued answers when
  delivery is disabled or unavailable, and retain message identity across retries.
- Report the recorded answer and actual delivery outcome from the MCP tool.
- Add an installed-artifact regression for the full Channel reply route, including
  consent, retries, failed delivery and acknowledgement-only messages.

| Candidate artifact | Value |
|---|---|
| Built from | `f52e8e4ed1dabcf413104986e7d63a5ecaef8ef2` |
| Tarball | `agents-can-communicate-0.5.7.tgz`, 396,613 bytes, 278 files |
| sha256 | `a515bb01e76a2912a16ddc89358dc1d60c149e7c8c1c0186cf837a83e91bfb18` |

The exact archive passed clean installation verification and upgrade from published
0.5.6. Both delivery decisions survived, and all 278 source, archive and installed
files matched. All 28 managed archive checks and the Channel reply regression passed
with the repository's four-file concurrency limit. A deliberate removal of the
live-offer callback makes the reply regression fail.

A real Claude reply automatically started the next turn of its original Codex peer.
That capture retains its original development-artifact provenance. This release's
archive differs only in manifest versions. Cold-start delivery remains unverified.
See [0.5.7 release evidence](docs/release-evidence/v0.5.7.md) for the capture and limits.

## 0.5.6 — release candidate

- Complete supported Codex setup when its managed standalone package is missing.
  The single setup choice includes the official download, matching CLI version,
  and verified local service start. Existing npm commands and shell profiles stay intact.
- Record download consent separately from older service-start consent. Preserve
  accepted and declined choices, and give an explicit command to change a refusal.
- Keep a missing `CODEX_HOME` stable through symlinked parent directories. Verify
  the installer checksum and recheck service and executable identities before use.
- Keep ACC usable after a prerequisite download or service-start failure. Report
  unsupported Codex versions directly and load remote download code only during
  explicit installation.

| Candidate artifact | Value |
|---|---|
| Built from | `0dc88c55d9d592fcddad88b85f49cc550fc90f48` |
| Tarball | `agents-can-communicate-0.5.6.tgz`, 396,369 bytes, 278 files |
| sha256 | `2f9a19c1f854c39d9f9ba11bbd88474fc684db9afd9c37a92b13396dba44e4b7` |

The exact archive passed clean installation verification, all 28 packed managed-runtime
checks, and upgrade from the published 0.5.5 artifact. Real npm Codex 0.154.0 on macOS
arm64 acquired its missing standalone package and started a verified private service.
Repeat install retained that service. All 278 source, archive and installed files matched.
Fifteen deliberate mutations failed the new verification gates. See
[0.5.6 release evidence](docs/release-evidence/v0.5.6.md) for scope and limitations.

## 0.5.5 — release candidate

- Recover missing runtime store contracts left by older updaters. Compatible
  Channels can keep running while the new release activates.
- Verify the referenced generation's identity, content hash and file modes
  before recovering metadata. Preserve explicit conflicting contracts, unknown
  native bindings and immutable live lease records.
- Include the recovery dependency in generated launchers and document recovery
  through a new global CLI when an old pending updater cannot discover the fix.

| Candidate artifact | Value |
|---|---|
| Built from | `d77d605d2035d0df5f1aa1404772155e41a29a4e` |
| Tarball | `agents-can-communicate-0.5.5.tgz`, 393,293 bytes, 276 files |
| sha256 | `494b53ff1f2a780983ef96b9d0db93e5a97342cbe88fbbaeca4b9c644a0ee2f3` |

The exact archive passed clean installation verification and recovery from the
published `0.4.4 → 0.5.3 → pending 0.5.4` chain. Both original Channels stayed alive
and answered after 0.5.5 activated. All 276 source, archive, installed and managed
files matched. All 28 packed managed-runtime checks passed on Node 24.4.0.
Eight deliberate mutations failed the recovery and launcher verification gates.
The final repack includes corrected verification tools and is byte-identical to
the archive used for the captured upgrade.

An already pending old updater needs `npm install -g agents-can-communicate@latest`,
then `acc update`, to load the new management reader. Truly unknown or different
contracts still block. See [0.5.5 release evidence](docs/release-evidence/v0.5.5.md).

## 0.5.4 — release candidate

- One install confirmation covers selected clients that need a decision. ACC
  records its source and preserves deliberate choices on reinstall.
- An approved explicit install can start and verify a missing supported Codex
  service. Preview, refusal, doctor, hooks, and automatic updates do not start it.
- Doctor separates saved consent, service readiness, and session bindings, and
  gives distinct instructions for missing grants and custom permission policies.
- Disabling incoming requests retains approved ACC-owned outgoing grants.
  Uninstall restores the owned configuration changes.
- macOS test fixtures respect the Unix socket path limit and observe actual
  process exit before classifying a PTY launch failure.

| Candidate artifact | Value |
|---|---|
| Built from | `4f50baf1ec17e00edc792bf3cd6e0f6c217386da` |
| Tarball | `agents-can-communicate-0.5.4.tgz`, 391,998 bytes, 275 files |
| sha256 | `05fa280269780b9f05cfccaa26a9787d4b8556d2e0b3b73b27e5e3827f645589` |

The exact archive passed clean installation verification and an isolated upgrade
from published 0.5.3. All 275 source, archive, installed, and managed files matched.
All 27 packed managed-runtime checks passed on Node 24.4.0. Real Codex 0.154.0
on macOS arm64 passed isolated service setup, repeat install, incoming-off grant
retention, uninstall restoration, and cleanup with this archive.

Automatic service preparation requires an existing matching managed standalone
installation. Client trust and a new session may still be required. Service
readiness does not establish message delivery or active sandbox access. See
[0.5.4 release evidence](docs/release-evidence/v0.5.4.md) for provenance and limits.

## Unreleased — complete delivery setup

- One install confirmation covers selected clients that need a decision. ACC
  records its source and preserves deliberate choices on reinstall.
- An approved explicit install can start and verify a missing supported Codex
  service. Preview, refusal, doctor, hooks, and automatic updates do not start it.
- Doctor distinguishes saved consent, service readiness, and session bindings.
  Missing grants and custom permission policies have separate instructions.
- Disabling incoming requests retains already approved ACC-owned outgoing grants.
  Uninstall still restores the owned configuration changes.

| Development validation artifact | Value |
|---|---|
| Built from | `70d308b85ab36e62ff38aced4c418fcea399705d` |
| Tarball | `agents-can-communicate-0.5.3.tgz`, 391,998 bytes, 275 files |
| sha256 | `006cb5750bfe014c6f8a7ea363b204582a619c887a291802950496c035c04aef` |

This unpublished development build retains the 0.5.3 manifest version. The archive
passed clean installed-package verification. Its bytes match the actual Codex
0.154.0 darwin-arm64 setup capture at `b0b9759`, including repeat-install identity,
incoming-off grant retention, and uninstall restoration. See the
[compatibility observations](packages/adapter-codex/COMPATIBILITY.md) for capture
provenance and limitations. The existing managed standalone installation remains
a prerequisite. Service readiness does not establish client trust, a bound
recipient, active sandbox access, message delivery, or login/reboot persistence.

Final syntax checks passed for 533 files. The full suite passed with 2,204 tests,
2,203 passes, zero failures, and one existing Gemini-uninstall skip. The final
whole-branch review had no findings. See
[development validation](docs/internal/evidence/complete-delivery-setup.md) for
mutation evidence, final gates, and capture limits.

## 0.5.3 — release candidate

- Bare `ack` refuses unanswered questions and requests with exit 5. Use `reply`
  to answer, clarify, or decline. Existing acknowledged receipts remain valid.
- Recipients can reply after acknowledgement and send later results after an
  earlier answer. Retry keys still prevent duplicate sends and conflicting reuse.
- All five skills distinguish receipt, scoped acceptance, and execution. They
  require an authorized next step or a question about missing continuation scope.
  Context-only transfers do not assign work. A completed original goal remains
  `complete`; `partial` is not a command to continue.

| Candidate artifact | Value |
|---|---|
| Built from | `cbf0aa189dd57cc81226cd3d0ae93c2716d37afa` |
| Tarball | `agents-can-communicate-0.5.3.tgz`, 386,345 bytes, 272 files |
| sha256 | `44076680198d9b6118af9dfc5333eee2d2bd7313aae4465351acd6200d70d08b` |

The exact archive passed clean installation verification and an isolated upgrade
from published 0.5.2. All 272 source, archive, installed, and managed files matched.
All 27 packed managed-runtime checks passed. Native model continuation remains
unverified for this archive; no capability claim changed. See
`docs/release-evidence/v0.5.3.md` for provenance, checks, and limitations.
The candidate has not been tagged or published.

Initial local syntax checks passed for 520 files. The full 0.5.3 suite passed with
2,137 tests, 2,136 passes, zero failures, and one expected Gemini-uninstall skip.

The first PR CI run exposed a timing race in the worker-poll test on Ubuntu.
The corrected test observes the actual idle interval before checking lock admission;
a mutation that holds the lock during that interval fails. The refreshed source
commit above produces an archive byte-identical to the initial candidate. Its
clean-install verifier and published-0.5.2 upgrade preflight passed again. See the
CI follow-up in `docs/release-evidence/v0.5.3.md` for the capture boundaries.

## Unreleased — handoff acceptance

- A bare acknowledgement can no longer silently resolve an unanswered question
  or request. It refuses without changing the receipt, inbox, or attention and
  asks the recipient to answer, clarify, or decline with `reply`.
- A recipient can reply after acknowledging a handoff, and send later results
  after an earlier answer. Distinct replies have distinct retry keys; retries
  and existing acknowledged receipts remain idempotent.
- All five skills distinguish receipt from scoped acceptance and execution.
  Incoming work requires a concrete authorized next step or a question about
  missing scope. Context-only transfers do not assign a backlog. Sender status
  describes the original goal honestly; `partial` is not a continuation signal.

| Development validation artifact | Value |
|---|---|
| Built from | `1c383bd100e884d7b1100de1dd2c6bd6f41f6027` |
| Tarball | `agents-can-communicate-0.5.2.tgz`, 386,345 bytes, 272 files |
| sha256 | `0e08924e9fbe0043f5a32cd146f619b4f03c146167f9b0c539fe98b031874921` |

This is an unpublished development build; the package version has not changed.
The exact archive passed clean installed-package verification. Mutation checks
cover the core contract and packed CLI/MCP. Five final synthetic skill samples
showed the intended scoped response, not executed work in real clients. No
transport or native-client capability claim changed. See
`docs/internal/evidence/handoff-acceptance/validation.md` for checks and limits.

Final syntax checks passed for 520 files. The full suite passed with 2,137 tests,
2,136 passes, zero failures, and one expected Gemini-uninstall skip.

## 0.5.2 — release candidate

- The skill says which commands its credentials belong to. The rule read "append
  them to the CLI examples below", which gave an agent no way to know that a command
  acting on the installation rather than as a participant refuses the pair. Observed on
  a real Codex session: it appended them to such a command, lost the call to `unknown
  option`, and reran it without them. The rule is now stated through what the arguments
  mean — they name the participant calling — and says that such a refusal is about the
  command rather than about the credentials. No machine-level command is named, because
  a skill that taught those would have models running the installer.
- An agent no longer re-fetches a message it was handed whole. "Fetch the selected
  message before acting on its contents" read as a rule, while the exception — an
  injected peer block is already the complete body — sat eight lines lower and read as
  an aside. The same Codex session applied the rule to a message that had arrived in
  full. Both now sit together: a header carries no body, so fetch the one you chose;
  a message that reached you with its body attached is complete.
- Each adapter installs one shim and the skill's examples name it. The examples carried
  the whole invocation — a data home, an interpreter and a script, up to 186 bytes
  repeated twenty-three times — because the command must run where `acc` is not on
  PATH and an agent that cannot run it improvises records by hand. One absolute path
  says the same thing: the shim holds the pinning, tries the pinned pair first and then
  the same fallbacks the hook shim uses, and unlike a hook it exits non-zero and says
  what is missing, because an agent told nothing went wrong is the case that produced
  hand-written store records in the first place. The shim is per adapter rather than per
  machine: one client pins a data home because its sandbox scrubs the environment, and
  another deliberately leaves it unset so an operator's own value still wins. On this
  machine the Codex skill loses 690 tokens and the Claude Code skill 262.

| Candidate artifact | Value |
|---|---|
| Built from | `797f9348f9b7e2f43ab7ad48e5d3e4aea552354f` |
| Tarball | `agents-can-communicate-0.5.2.tgz`, 383,868 bytes, 272 files |
| sha256 | `30ca8feff644ab612c249cf68a4ccae5c87632d931823e82f7467c1a936c9578` |

The exact archive passed installed-package verification and all 27 packed managed-runtime
checks, covering install, bootstrap, reinstall, update, degraded update and diagnostics.
The full suite passed with 2,124 tests, 2,123 passes, zero failures and one skip, which
is the uninstall case that requires Gemini CLI to be absent and it is installed on the
capture machine.

Both wording defects were found by reading the transcript of a live Codex session that
had been asked, over ACC, to check its own diagnostics. See
`docs/release-evidence/v0.5.2.md`.

## 0.5.1 — release candidate

- Codex permission ownership survives the client writing its own tables. ACC appends its
  permission block at end of file and records the TOML table that encloses it, then tells
  the user to trust ACC's hooks in Codex — and Codex writes each trusted hook as a new
  `hooks.state` table above that block, changing the enclosing table. ACC read its own
  documented setup step as a third-party edit: `acc doctor` reported working sender
  permissions as unverified and advised a reinstall that could not repair them, and
  `acc uninstall` would have left the block behind for manual review. The enclosing table
  is now compared only for a block whose first declaration is a bare assignment, because
  only such an assignment takes its meaning from the table above it; a block that opens
  with its own header states its full path and is unaffected by what precedes it. Live
  delivery itself was never broken by this — only the reporting and the clean removal.
- Tests no longer leave their fixtures behind. `node:test` exposes cleanup through
  `t.after`, which a test declared without its context cannot reach, and seven files took
  a bare `mkdtemp` instead; the reclamation race test alone built 200 fixture trees per
  run. A full suite left gigabytes in the system temp directory, invisible to CI because
  its runners are discarded. Disposable roots now come from one shared helper that
  registers their removal, and the race test clears each trial as it goes so its peak
  usage is one fixture rather than two hundred. One further fixture escaped for a
  different reason: its cleanup rebuilt the directory name from the prefix it asked for,
  which never matches the random suffix `mkdtempSync` actually appends, so every run
  removed a path that did not exist and kept the one that did.

| Candidate artifact | Value |
|---|---|
| Built from | `f438cf8de8f2daac16fe975413df1491f3f1f4ae` |
| Tarball | `agents-can-communicate-0.5.1.tgz`, 382,983 bytes, 272 files |
| sha256 | `ac2d466cafbb5d92f29c6d659b20c80575ef8baae478e2637452669aee2b1027` |

The exact archive passed installed-package verification and all 27 packed managed-runtime
checks, covering install, bootstrap, reinstall, update, degraded update and diagnostics.
The full suite passed with 2,117 tests, 2,116 passes, zero failures and one skip, which
is the uninstall case that requires Gemini CLI to be absent and it is installed on the
capture machine.

Live delivery between Claude Code 2.1.268 and Codex CLI 0.154.0 was captured on a machine
wiped of every ACC trace beforehand, installing from the public registry. Both directions
were served natively — `claude-channel` and `codex-app-server` — and the peer-to-peer leg
took seven seconds from request to answer. See `docs/release-evidence/v0.5.1.md`.

## 0.5.0 — release candidate

- Activation of a new managed runtime generation no longer waits for every live process
  to exit. It waits only for holds — runtime leases and native binding records — whose
  declared store contract differs from the incoming generation's, or is unknown; a hold
  that declares a matching contract no longer blocks. Runtime leases and binding records
  now carry that declared contract, and the wait notice names each blocking hold's
  contract alongside its process. Records written before this change declare no contract
  and still hold, so the first update after this ships still waits for every process;
  later updates do not.
- A session finishes on the generation it started with. The first ACC code in a session
  records a pin naming its generation root, version, store contract, client PID and
  creation time; hooks resolve through that pin and keep loading the pinned generation's
  code after the active pointer moves on. `SessionEnd` and the same confirmed-dead-PID
  sweep that reaps stale leases remove abandoned pins. A pin whose declared store contract
  differs from the running generation's, or declares none, is not followed: those hooks run
  the active generation instead, the same fallback a missing or unreadable pin already got.
- Native delivery eligibility is judged against the version that will actually serve,
  not the binary ACC detected. The minimum-version floor, prerelease refusal and denylist
  now apply to the reported serving version on the capability probe, the session
  handshake, the Codex receiver's own version check, and the delivery router's offer
  path, so a service that restarted onto a different build no longer turns delivery off
  by version identity alone. The delivery binding a session publishes records that same
  serving version, so the record the router reads and the receiver record the adapter
  keeps name one version rather than two, and the Codex receiver resolves a binding by
  its opaque endpoint reference alone — the last comparison of two stored version
  snapshots is gone. Without that, a client whose background service had updated under
  its CLI published one version and recorded another, and every send fell back to
  durable on the difference. A version below the minimum reports `below_minimum_version`
  naming that version instead of a generic probe failure, and a service that drops below
  it while a binding is open is reported as a version mismatch rather than as a protocol
  mismatch.
- `acc doctor` reports what can be delivered rather than what was bound. A binding that
  looks live is re-verified through its own adapter — bounded, read-only, renewing no
  lease and writing no record — so a session whose receiver can no longer take a push
  reads as degraded and names both the condition and something to do about it, instead
  of the lease alone answering `local transport active`. The client's own line stops
  claiming an active transport when none of its bound sessions can take one. A receiver
  serving a different version than its binding recorded is named rather than hidden, and
  a client with nothing to re-verify is reported exactly as before.
- `acc uninstall` retires the binding records and pins its own install produced instead
  of leaving them to block the next install, when the removal leaves no client installed.
  Runtime leases are deliberately left alone: a lease also protects the generation its
  process is executing from against reclamation, so retiring one would let the directory
  a live process is running from be deleted. Uninstalling also empties `control.targets`,
  so nothing remains for the maintenance path to inspect until the next install
  repopulates it, and a subsequent install and update proceed with nothing left over from
  the previous one.
- A restart of a client's background service is offered when the version that service is
  actually running fails the adapter's captured native-delivery contract, or when the
  service still holds a native binding. Where the adapter has no verdict to give — its
  contract captured nothing for this platform, which is every machine but macOS arm64, or
  it declares no native delivery at all — the served version is compared with the CLI's, as
  it was before. A Codex CLI that updated while its daemon kept serving the previous build
  no longer produces a restart prompt that would disconnect open clients.
- A generation directory is removed once no pin and no lease references it, under the
  manager lock, and only when no live or unknown holder could still reference it, instead
  of accumulating indefinitely.
- A store read no longer fails on macOS because a managed directory was renamed while it
  was being read. `realpath` there answers with the name a directory carries at the moment
  it replies, so an ordinary writer-lock handover — the lock is granted, reclaimed and
  released entirely by rename — could report `managed directory escapes the canonical store
  root` and take the write with it. Each segment of a managed path must now resolve to a
  child of the directory the previous segment validated, and a segment answering to a
  different name must still be the same directory. A path that resolves outside the store,
  or into another directory inside it, or through a symlinked ancestor, is refused.

| Candidate artifact | Value |
|---|---|
| Built from | `99737db899d92b2d26bea2016571cf1878b4c84a` |
| Tarball | `agents-can-communicate-0.5.0.tgz`, 382,589 bytes, 272 files |
| sha256 | `8be810cf1f85eca96c63f79325c13ace80cfa5e34b7bc999b09abe1ea03bf62b` |

The exact archive passed installed-package verification and all 27 packed managed-runtime
checks, covering install, bootstrap, reinstall, update, degraded update and diagnostics.
The full suite passed with 2,115 tests, 2,114 passes, zero failures and one skip, which is
a machine fact rather than a result: the Gemini CLI is installed on the release machine, so
the case that requires it to be absent cannot run there. This candidate has not been tagged
or published.

## 0.4.4 — release candidate

- `acc update` can ask once to restart a verified Codex service on macOS arm64.
  A detached worker waits for idle work, refreshes integrations, restarts and verifies
  the service, and records progress for `acc doctor`. `--yes` provides explicit
  noninteractive consent; background checks never grant that permission.
- Native delivery consent and existing activation setup survive updates when a service
  or feature probe is unavailable. Effective capability still reports degradation.
- Update diagnostics group bindings and leases by actual PID, name concrete blockers,
  and refresh stale pending notices. Unknown process ownership remains a hold.
- Background update workers release their update lock between polls. New management
  entry points can recover older pending runtimes and retire a verified obsolete ACC
  updater while preserving the integration-write fence.
- Update and service-recovery limitations, first-hop bootstrap and client reconnection
  requirements are documented. Workspace data format and delivery defaults are unchanged.

| Candidate artifact | Value |
|---|---|
| Built from | `1731a3b8285147bb74e297b9775a7e2b47983a85` |
| Tarball | `agents-can-communicate-0.4.4.tgz`, 362,506 bytes, 269 files |
| sha256 | `3ec046c2524c0bb35fe1d0b0f9fa07f03e53ab81e439ec80cdd48b0fce04196e` |

The exact archive passed installed-package verification and an isolated upgrade from
published 0.4.2 with 0.4.3 already pending. One real-terminal confirmation completed
private Codex daemon maintenance after the requesting command exited. All 269 archive
files matched the activated runtime. See [candidate evidence](docs/release-evidence/v0.4.4.md)
for failure checks and limits. The final full suite passed with 2,017 passes, zero
failures and one environment-dependent skip. The mandatory pre-push gate repeats
release checks. This candidate has not been tagged or published.

## 0.4.3 — release candidate

- Live opt-in configures Codex outgoing socket access on macOS arm64 with Codex
  0.153.4 or newer, including before its local daemon becomes available. Default
  workspace permissions and ACC-only legacy roots are migrated; custom policies
  remain untouched and visibly unverified.
- Permission selection, proxy and local grants are owned and restored together.
  Reinstall is stable; off/uninstall preserves edited components and dependent
  settings without reparenting foreign TOML declarations.
- Install previews and consent disclose the outgoing permission setup. Doctor reports
  outgoing configuration separately from receiving-channel state and gives the
  supported command for a missing Codex daemon.
- EPERM/EACCES in either native transport remain `transport_permission_denied`
  through router and durable offer events. CLI explains the sender-side block;
  the recorded message remains queued. macOS channel paths no longer vary with TMPDIR.
- README, onboarding, configuration, troubleshooting and upgrade documentation are updated.

| Candidate artifact | Value |
|---|---|
| Built from | `7583e437651c93285650f6bcf983d677b850393f` |
| Tarball | `agents-can-communicate-0.4.3.tgz`, 347,612 bytes, 259 files |
| sha256 | `eeea525e9b15f25b09d5ec08e6754574b684e447bebe5798b264b088b9a2fa8d` |

The exact archive passed installed-package verification, all 23 managed-update
checks, and an upgrade from published 0.4.2. All 259 source, archive, installed and
active managed files match. A fresh Claude 2.1.267 → Codex 0.154.0 → Claude live
round trip passed with installer-generated permissions and two native offers.
The real Codex sandbox allowed ACC sockets and denied unrelated Unix/TCP endpoints.
See [candidate evidence](docs/release-evidence/v0.4.3.md) for setup and limitations.
The full suite runs after this evidence commit through the mandatory pre-push gate.
This candidate has not been tagged or published.

## 0.4.2 — release candidate

- A genuine prompt restores ACC participation after detaching a solo session whose
  ephemeral owner was removed. It retains the participant address, uses fresh session
  credentials and refuses a replacement that appears during client probing.
- Doctor reports the last native binding attempt for each current session, including
  absent delivery consent, an unidentified client process and handshake failures/timeouts.
  Diagnostics replace one small record per hook owner, stay outside repositories and
  agent context, and cannot establish current delivery from a previous handshake.
- Installation offers to save Codex delivery consent even before a compatible local
  service/session is available. It leaves activation gated by the live verification.
- Install and doctor report delivery policy, missing setup, current channel state and
  the actual fallback separately. Declining live delivery no longer promises uncertified
  next-turn delivery. Doctor distinguishes existing Claude launch policy from current
  Codex recorded consent and ignores hook-only bindings when reporting native delivery.
- Claude install and doctor now ask users to check client-side Channels activation.
  A connected MCP server and an active ACC transport do not verify that Claude admits
  inbound messages. Historical capture failures are no longer presented as current state.

| Candidate artifact | Value |
|---|---|
| Built from | `7b082884f55e6ccc86d9e292c4dd647a6696352e` |
| Tarball | `agents-can-communicate-0.4.2.tgz`, 340,886 bytes, 255 files |
| sha256 | `d509cd6a43c92e6fc0a5227a1a5499dfde0636385ede910f289a5c81c059a555` |

This unpublished candidate passed exact installed-package verification and the managed
upgrade from published 0.4.1 through `acc update`. All 255 source, archive, installed and
active managed files match. Existing workspace bytes, client settings, delivery consent
and update preferences were preserved. The upgraded hooks produce per-session diagnostics
in both doctor text and JSON. All 23 managed-update checks and eight focused ownership
checks passed on macOS arm64 / Node 24. Syntax checks passed for 474 files.

The complete suite runs after the evidence commit, including the mandatory pre-push gate;
its result is reported with the PR. No new client capability is certified. See the
[candidate evidence](docs/release-evidence/v0.4.2.md) for mutations, native-client limits
and the verified upgrade procedure.

## 0.4.1 — release candidate

- Grok install, doctor, and uninstall respect `GROK_HOME`, including paths with spaces;
  an empty or unset value keeps the default `~/.grok`.
- Grok can obtain its own CLI session arguments through terminal-tool hook context.
  A public status call supplies the pair for subsequent owned commands; peer bodies
  still require inbox reads, and closed or missing owners are never adopted.
- Hooks now explain when a workspace contains ACC's own state, as when a client
  starts in `~`, and tell the user to restart in a project directory. Failures still
  let the client continue and do not reflect arbitrary error details.
- Reinstalling after a full uninstall restores the remembered automatic-update setting.
  Explicit opt-outs remain off, and a partial uninstall failure keeps updates paused.
  Existing 0.4.0 uninstall records cannot recover a lost preference; use
  `acc update --auto on` once if updates should resume.
- README and onboarding now cover current client activation, Grok ownership and inbox
  limits, automatic-update controls, bounded context, and historical recovery.

| Candidate | Value |
|---|---|
| Built from | `efee0d0818d561ceffcb30129e26eaff6c17a6d7` |
| Tarball | `agents-can-communicate-0.4.1.tgz`, 333,744 bytes, 249 files |
| sha256 | `6c306ca6b50014e8b00137a5907260dc08d4508ebb0086189d5d880f0cc539fe` |

The exact archive passed package verification and the published-0.4.0 managed upgrade
preflight; all 249 source/archive/installed/managed files match. Before the documentation
refresh, a real Grok 1.0.24 session used byte-identical runtime and integration files for
owned work, a note and a complete handoff.
See [0.4.1 candidate evidence](docs/release-evidence/v0.4.1.md) for validation and limits.
Publication remains a separate maintainer action.

## 0.4.0 — 2026-09-08

- Independent peers now recover ordinary coordination, exact-revision review, correction,
  and durable handoff flows across process exits, late replies, and new session owners.
  Claim and lifecycle fixes keep ownership truthful during concurrent work and recovery.
- Default CLI/MCP inbox listings and `acc://inbox` now return bounded, read-only
  `{items, nextCursor}` summary pages. Callers that previously received every body and
  advanced every receipt must select an id and use the explicit full read API.
- Decisions can explicitly supersede or withdraw earlier decisions. History preserves every
  branch and surfaces unresolved conflicts instead of choosing the newest timestamp.
  ACC 0.4.0 reads 0.3.1 history, but 0.3.1 readers reject the new `decisionChange` field
  after one is written, so participating installations must upgrade together. See
  [Upgrading from 0.3.1](docs/UPGRADING.md) for the response-shape and data-compatibility
  changes.
- A normal `acc install` enables managed automatic updates, and plain `acc update`
  downloads and applies an available stable release. Live ACC processes, including idle MCP
  servers, hold activation until confirmed process exit. Native bindings hold until observed
  client SessionEnd cleanup or confirmed process death; unknown PIDs remain holds. ACC does
  not manage the vendor daemon. Restart clients after integration changes and complete each
  client's activation or trust review; copied files alone do not prove hooks are active.
- Codex live delivery can reuse an opted-in, already-loaded LocalDaemon thread without rewriting launch arguments. Exact receiver/workspace checks, safe binding refresh and wrapper migration preserve durable fallback and client-owned configuration.

### Candidate evidence

| | |
|---|---|
| Built from | `cc5b875787e0c6ece75a71e5a9acd8f36cc31d9b` |
| Tarball | `agents-can-communicate-0.4.0.tgz`, 330,508 bytes, 248 entries |
| sha256 | `76b96ca1a8ac6f8b2682e5e4e2fe878b57882752ab944cd4239ce16a6721c9a0` |

This combined candidate includes PR #116. The saved archive passed installed-package verification
and the published-0.3.1 upgrade preflight; 248/248 source/archive/installed/managed files match.
See [candidate evidence](docs/release-evidence/v0.4.0.md) for current validation status and limits.
Recorded local artifact checks completed; final review and publication approval remain separate.

## 0.3.1

The one question a new user is asked is now a decision rather than a manifest. It opened
with `Enable native live delivery for Claude Code 2.1.260?` over internal artefact names -
a shim, a PATH block, a config entry - none of which anyone is choosing between, and it
never said what the reader would actually live with: from now on the client stops and asks
to allow development channels at every start. It also left its own shape unexplained. A
bare `[y/N]` reads as "not recommended", and one question among four installed clients
reads as though the other three were forgotten; both are now answered where they are asked,
and the "only client" half appears only while it is true. What gets written belongs to
`--dry-run`, and how to undo it belongs to the moment someone wants to undo it.

The entry pages now describe the product as peer coordination among independent sessions,
not as a human-operated messaging tutorial. You open the clients you already use, give
each agent an ordinary task, and let the installed integration provide peer awareness and
the coordination interface. The agents decide whether their work overlaps, whom to ask,
and what to agree on; ACC does not assign work or promise that every model will coordinate
on every task. The CLI reference still exposes the exact communication operations for
inspection, while separating them from the setup commands a person runs.

The README now leads with that workflow and the analogy to coordination among subagents,
extended across the independent sessions a user opens. A compact, explicitly illustrative
exchange shows agents discovering an interface dependency without turning the dialogue
into a guaranteed script. Setup, delivery limits, worktrees, privacy and removal remain on
the entry page; deeper concepts, architecture and protocol details live in the documentation
map instead of making the README an architecture tour.

A peer can be addressed by the client it runs in, and every example that taught that now
works. `--to models` shipped in the README, the getting-started guide, the CLI reference
and all five skills; `--to claude_code` was in every skill's request example. Recipients
were exact participant ids only, so both produced exit 4 - and the skills tell an agent to
report a failed command briefly and carry on, so an agent following its own instructions
stopped coordinating on its first attempt and said little about why. Rather than teach
`codex-fbqX8o`, the product accepts what an agent knows about its peers: a name matching no
participant is tried as a client name, and one live session of it resolves. Two refuse and
name them, the way `--session` already refuses to choose between two sessions of one client.
An exact participant id is never overruled, and the recorded message names the participant
rather than the client it was reached through. A new gate checks every `--to` in the
documentation and the skills, because the executable-doc test only runs blocks marked as
commands - which is how eighteen wrong examples survived. Running those examples against an
installed build then found one more: a client name never resolves to the sender own client,
so each skill has to name a peer rather than the client that ships it.

The documentation says the same thing on every page now. Three generations of truth had
been live at once: pages from 0.2.0 said no adapter had passing live-push certification,
pages from mid-branch said two adapters ship a native transport, and the Codex row in the
capabilities matrix contradicted the paragraph above it. The README still listed Codex as a
passing capture; getting started never mentioned the one question a new user is asked;
troubleshooting blamed fallbacks on failure captures two releases old. Every page, both
compatibility timelines and both delivery-capture READMEs now describe what 0.3.0 ships.
The skill text every agent reads was already right and is untouched.

Two tests wrote down facts about the machine that ran them as if those facts were universal,
and CI had been red since 0.3.0's feature merge because of it - through the release, which
went out with a red matrix nobody had looked at.

One asserted that installing with `--delivery actionable` reports native delivery wired.
Native delivery is captured on `darwin-arm64` and nowhere else, so on Linux the install
correctly reports it off. It is now two tests instead of a skip, because the second is worth
having on its own: a platform with no capture must be told so and have **nothing** wired -
no channel entry, no launch shim carrying the native flag - which is the rule the whole
contract exists for, and is only checkable where there is no capture.

The other bound a fake Codex control socket under the temporary directory. macOS caps a Unix
socket path at 104 bytes; the client dictates a 42-byte suffix, and a macOS runner's
temporary directory is about 47 more, so binding failed with a bare `listen EINVAL` that
named nothing. Measured: 113 bytes on CI against 61 for the replacement. The socket now
lives under a short base, as the Channel already does for this reason, and the length is
asserted before binding so the next path that grows says why it broke.

Both passed locally and only failed elsewhere, which is the point: a suite run on one
machine cannot see them, and the platform matrix is what does.

`docs/RELEASING.md` now treats a release candidate as two auditable commits. Commit A is a
clean tree containing every packed byte and release gate; the exact saved tarball is then
packed and verified in isolation. Commit B records evidence without changing the packed
artifact, after which the full suite makes candidate freshness a normal passing gate. A
supplied tarball deliberately verifies as `revision unknown`, so its source is the clean
commit captured immediately before packing rather than a later evidence commit. Publishing
still uses the verified tarball by filename, while the 0.3.0 authentication result is kept
as history rather than generalized into current npm credential advice.

| | |
|---|---|
| Built from | `df7d246fe86a360ab4386a7409977b54e75c83dd` |
| Tarball | `agents-can-communicate-0.3.1.tgz`, 256,236 bytes, 196 entries |
| sha256 | `2de2aa9f55053baac078d181423984ee2e91660b7945ad8f8bbba7b2ddcbbb0a` |
| Node | 26.5.1; package requires Node >=24 |
| Verified on | macOS 26.6.2 (darwin 25.6.0, arm64) |
| Native live delivery | Not re-captured. `cli/src/install-command.mjs` and `core/src/conversations.mjs` are the only shipped `src/` files that changed since `v0.3.0`, and neither is transport, so 0.3.0's Claude Code certification and its Codex withdrawal still describe what ships here |
| Durable fallback | Exercised through the installed tarball: a full coordination cycle in a workspace with no Git, leaving nothing behind in the project |
| Not supported | Windows - still no capture, and the POSIX client probes do not certify it |

The tree was clean at `df7d246`, so `verify-package.mjs` printed no dirty warning. It was
given the saved tarball rather than the tree and therefore reported `revision unknown`; the
candidate commit above was captured while the tree was clean immediately before packing.

## 0.3.0

Claude Code sessions can now be reached while they are running. A peer's question arrives in
an idle session without a human prompt, is answered through an explicit reply that becomes a
real ACC record, and waits behind a turn that is already in progress rather than
interrupting it. Codex's live-push claim is withdrawn in the same release: its transport
works, but the mode that reaches it hides which workspace the session belongs to, and a
session ACC cannot place must not be addressed. Both are the same rule applied honestly -
delivery is claimed where it was observed and nowhere else.

ACC now has one end-to-end engineering tour for readers who want to understand the system
before trusting or extending it. It follows a real interaction from client startup and
workspace identity through record-first storage, inbox and next-turn delivery, reply,
receipt transitions, crash recovery, and the peer-content trust boundary.

`acc doctor` now reports native-delivery state from the shell it actually runs in. It had
built its detection context without a shell, so every shell-bootstrap client degraded to
`unsupported_shell` - a zsh install with a working shim read as degraded on every run, the
same shape install already resolves.

The Claude Channel now answers MCP when no ACC session is bound to the client. Claude spawns
that child for every session enabling the plugin, not only for the ones ACC's shim launched
with the development-channel flag; with nothing to bind it returned, left the event loop
empty, and exited without answering `initialize`, which Claude reports as a server that
failed to connect. The unbound case is now a complete server that declares no channel it
cannot serve and offers no tools.

The Channel also waits for the binding its session's SessionStart hook is still writing.
Claude spawns the child while that hook runs - on a measured 2.1.259 launch the client, the
child, and the binding all landed within two seconds - so a single lookup won or lost a
sub-second race, and losing it was permanent: the session kept the unbound server and native
delivery never activated, with nothing in the record saying why. The lookup now retries
until the binding appears, bounded so an unbound session is still answered.

The Channel now also extends its endpoint lease while it is serving. The registration was
written once and never renewed, so on a measured capture a session that had just live-pushed
and been answered read as `reachable: false` about two minutes later - same process, same
socket, still listening - and every later message fell back to the durable inbox. Renewal
runs well inside the lease, stops when the channel closes, and keeps the endpoint identity
so a peer that already resolved it is not locked out.

The Channel's reply instructions now name a fallback. They named `acc_reply` as the only way
to answer; on a measured session the model reported that tool was not loaded in its context
and would have failed without first fetching its schema, and it recovered only because it
thought to look. The `acc` CLI is already a real reply path, so it is named as the fallback -
while answering peer content in ordinary output stays forbidden, being the one route that
records nothing.

Finally, the native handshake spends the budget it was already given. Both sides are started
by SessionStart - the hook writes the session binding then handshakes, while the Channel is
still waiting for that binding before it can register - so the endpoint appears after the
handshake begins, and a single read gave up on a channel moments from ready. The budget is
now spent waiting for it, without relaxing the rule that two sessions never share an
endpoint.

An idle session no longer loses live delivery. The binding's lease was written once by the
handshake and moved again only by a turn, and Claude Code publishes no heartbeat - so a
session sitting idle, which is the case live delivery exists for, expired under a channel
that was still serving: measured, a question was live-pushed and answered natively, and two
minutes later the same process and socket read as unreachable. The endpoint's owner now
extends the lease, and giving a binding up became its own recorded fact so that a channel
still renewing cannot undo a retirement. A retired binding is absent from status rather than
reported unreachable. A record written before that field existed stays readable: adding it as
required made `acc status` fail outright against a store that had been working, and a
coordination tool must not refuse to read what it wrote yesterday.

Codex native delivery is withdrawn. Its App Server queue capture was real and the transport
still works, but the mode that capability needs - `codex --remote unix://` - runs the session
inside the daemon, and both the hook payload's `cwd` and the App Server's own thread record
then name the daemon's directory instead of the session's. ACC placed such a session in an
unrelated workspace and injected that workspace's peers into it, and nothing ACC can reach
carries the real one. `delivery.livePush` is false, no native descriptor is declared, and the
probe and handshake answer `workspace_identity_unavailable`. The failure is recorded as its
own capture rather than by rewriting the passing one. Codex keeps next-turn delivery and the
durable inbox.

Gemini CLI is certified on the version it actually ships as. The tier named 0.37.0 while the
installed client was 0.57.0, and this matrix admits one exact version, so every capability
resolved false on a machine where the mechanism worked: such a session was recorded as
advisory and manual, and the router did not treat it as next-turn certified, so a peer's
message stayed in the inbox when it could have been projected. Erring that way is the safe
direction and still the wrong answer. Everything was measured again on 0.57.0, all of it
from one session. The deny contract holds, and so does the trap in it - the
`hookSpecificOutput` shape other clients honour still does not deny here. Injection is now
verified at the far end rather than at the hook: printing an envelope proves only that
something printed, so a marker was looked for in the request the client sent to its model,
and arrived as the client's own `<hook_context>` part. 0.57.0 also brings this client's
quietest failure yet - an untrusted folder does not fail, it downgrades the approval mode,
and the downgraded toolset has no write or shell tool, so a guard never fires and nothing
names trust as the reason. Certifying the version people run necessarily takes the claim
away from 0.37.0; that capture stays in the repository and in provenance with its original
digest rather than being rewritten.

A second Claude session in the same workspace no longer takes the first one's identity.
The Channel decided which session it served partly by counting: if exactly one session was
live, it took that one. On a single-session machine that looked safe. But the Channel starts
while its own SessionStart hook is still writing its binding, so the only binding a second
client can see at that moment is the first client's - and the bounded wait added earlier to
survive that race locks the wrong answer in on the first attempt, because a foreign binding
is complete, live and plausible. Measured on two real 2.1.259 sessions: both Channels
registered an endpoint under the first client's pid. The session that had been receiving
live messages fell back to the durable inbox while it was still online, and an `acc_reply`
from the second window would have been recorded as the first session's answer - a reply
naming the wrong author, which is worse than a message that does not arrive. The rule that
refuses two registrations for one client is not the bug here; it is the only thing that
noticed. A Channel is spawned by its client, so its own ancestry names that client and no
race can change it, and ownership is now decided by that alone. One that cannot name its own
client serves nobody rather than guessing.

The release capture then ran again on the fixed build and is recorded for 2.1.260 - the
client updated itself mid-capture, so the version recorded is the one the delivery events
actually carry rather than the one the run started on. Idle offered, busy queued behind a
running turn, reply routed as a real ACC record, one message id for a repeated send, and a
killed transport leaving the next message queued. It is evidence beside the 2.1.258 anchor
rather than a new anchor - the contract has no maximum so that a newer client is admitted by
probe and handshake, and this is the run that exercised that rather than replacing the tier
it rests on: two minor versions of drift, served without a capture at either of them. Two smaller facts came out of it: a note to
an `actionable` install is deliberately not pushed, because nothing about it needs acting
on; and a recipient whose presence has gone stale is still reachable natively, because
presence and delivery are separate facts.

An uninstall that changed nothing no longer says it edited anything. Running it a second
time printed `edited` for six of the operator's configuration files - Claude settings, two
plugin registries, the Codex config, Gemini settings, a marketplace manifest - whose bytes
it had not touched, because that one line came from the plan while every other line on the
report came from the run. The packed verifier already treats an empty change set as the
definition of a no-op, and the report a person reads now uses the same one.

Codex's own explanation of the withdrawal was still the old one. `acc doctor` and the
install report read out the adapter's delivery diagnostic, and it named the 0.152.0
capture's absent app-server control socket - which is not why delivery is off any more. On
0.152.1 that socket is present and the queue works; what stops delivery is that the mode
reaching it reports the daemon's workspace instead of the session's. So an operator was
being sent to look for something that is already there. The message now names the version
it was measured on, the boundary that actually stops delivery, and that it is not a
misconfiguration to repair - the part that decides whether someone keeps trying. A stale
launch-time cache from before the withdrawal cannot bring the capability back either,
verified against the installed tarball: the check refuses before it ever reads the cache.

Worth naming as the pattern behind both of those: certification is pinned to exact versions
while clients keep moving. Codex was the harmful face of it, a claim that had become wrong;
Gemini was the benign face, a truth that was not being claimed. Native delivery already has
the cure - no maximum version, admitted by probe and a generation-bound handshake, which is
how Claude 2.1.260 is served by a 2.1.258 anchor - and the older capability matrix does not.
That asymmetry, not either client, is the thing left to fix.

| | |
|---|---|
| Built from | `7705649ed6dc9e192d4d03b8867537865f3a1a1e` |
| Tarball | `agents-can-communicate-0.3.0.tgz`, 253,715 bytes, 196 entries |
| sha256 | `b558234ea050248dd461e2a753b2aaa0270d72166b617653de2968bdf1b53b18` |
| Node | 26.5.1; package requires Node >=24 |
| Verified on | macOS 26.6.2 (darwin 25.6.0, arm64) |
| Native live delivery | Certified: Claude Code, anchored at 2.1.258 and captured again on 2.1.260 through the installed tarball. Withdrawn: Codex — the queue transport works and the mode reaching it hides the session's workspace |
| Durable fallback | A killed transport left the next message queued on the durable path; an uncertified or unknown version keeps `acc inbox` |
| Not supported | Windows — no capture, and the POSIX client probes do not certify it |

The working tree carried an untracked `docs/assets/` directory when this was packed, so
`verify-package.mjs` printed its dirty warning. No tracked file was modified and nothing
under that path is in the package allowlist, so the digest above is a true statement about
`7705649`; it is recorded here rather than left for someone to rediscover.

The packed artifact contains `docs/HOW_IT_WORKS.md`; its README and documentation map link
to it, and the clean-consumer verifier proves every packaged Markdown link resolves. The
page separates the universal durable inbox, exact-version next-turn projection, and the
native live-push seam instead of collapsing all three into “delivery.” It also names the
shortest source-code path for auditing each claim.

Full commands, mutations, environment and limitations are in
[the v0.3.0 release evidence](docs/release-evidence/v0.3.0.md).

## 0.2.0

ACC is communication-first: independently opened agent sessions discover peers, publish
intent, exchange addressed questions and answers, and retain the exact thread and receipt
state without appointing a coordinator or copying peer text through a human. Claims remain
advisory protection around that communication layer, not the product's centre.

| | |
|---|---|
| Built from | `6188f72a0ff1cb97c457a01b0c131f0fdbdd5fcc` |
| Tarball | `agents-can-communicate-0.2.0.tgz`, 201,295 bytes, 177 entries |
| sha256 | `4ef3d36208421b6659382b9253c5bdcebcaf679b352dd2945f0e3247e527b6f3` |
| Node | 26.5.1 for this release proof; package requires Node >=24 |
| Verified on | macOS 26.6.2 (darwin 25.6.0, arm64) |
| Native live delivery | Not certified: Codex 0.152.0 had no daemon control socket; Claude Code 2.1.252 stopped at the development-channel warning |
| Durable fallback | Packed Claude↔Codex question/answer flows passed through addressed inbox recovery with explicit downgrade |
| Not supported | Windows — measured as broken in the retained platform baseline |

The package verifier installs into a clean temporary consumer and drives only its installed
`acc` boundary; the separate packed acceptance invokes the installed hook and MCP binaries
and bundled packages. Together they prove both Claude-to-Codex and Codex-to-Claude
question/answer threads, `retrieved` then `acknowledged` receipts, idempotent retries,
generation restarts, stale-binding rejection, unknown-version downgrade, double uninstall,
exact foreign client-home topology restoration, and no ACC state inside the project.

The final candidate also closes the storage and delivery races found during release review.
A writer prepares its owner record before atomically publishing the whole lock, can recover
an ownerless directory left by the former publication sequence, and cannot remove or be
overwritten by its successor. Concurrent immutable publishes retain only accepted bytes,
and uninstall keeps its ownership recipe until all cleanup succeeds. Room-message
retrieval, hashed receipt keys, offer-failure attribution, MCP inbox receipt transitions,
and the attach/materialisation boundary now share the same durable semantics under
concurrency. On an uncertified client/platform combination, a tight context budget now
keeps the exact `acc inbox --message …` recovery command visible without exposing the peer
body or advancing its queued receipt.

Native client claims remain deliberately narrower. The retained Codex and Claude captures
are failures, not passing evidence, so v0.2.0 installs no native live channel for them.
Exact older certified tiers may use next-turn hooks; uncaptured versions keep the durable
`acc inbox` path. Full commands, mutations, environment, and limitations are in
[the v0.2.0 release evidence](docs/release-evidence/v0.2.0.md).

## 0.1.18

Grok is a first-class adapter. `acc install` writes `$GROK_HOME/hooks` and
`$GROK_HOME/skills` (default `~/.grok`) and does not depend on a Claude Code
plugin being present. Grok sessions attach as harness `grok`, not `claude_code`.
Turn injection and write/shell guards stay false until captured on this client.

Coordination now survives model-context compaction without flooding the next
context. Repeated client starts resume the bound ACC generation, ambient hooks
show one compact trigger instead of a roster and unrelated claims, and a
targeted inbox/reply path recovers and closes the exact message that matters.

| | |
|---|---|
| Built from | `344b7f0` |
| Tarball | `agents-can-communicate-0.1.18.tgz`, 159 KB, 122 entries |
| sha256 | `5ede54cd894f41adc24089638356896e8284b95e4170ad6beede4753b88f386b` |
| Node | 24 (current production LTS) |
| Verified on | macOS 26.6.2 (darwin 25.6.0, arm64) and Linux in CI |
| Not supported | Windows - untested rather than known-broken |

Client compaction used to run `SessionStart` again and attach a second session,
leaving stale duplicates in presence. The runner now resumes the exact live
binding without emitting another semantic event. Normal peer presence projects
as a single trigger, deduplicated by participant; unrelated roster rows and
claims stay out of the model context, while actionable messages and claim
conflicts remain visible. An over-budget message points to `acc inbox --message
<id>` rather than teaching agents to dump `sync --scope full`.

`acc inbox` and `acc reply` are available through core, CLI, and MCP. The inbox
can recover an exact delivered note from its one-turn breadcrumb, and reply
records the linked answer and acknowledges the original message in one storage
transaction. The installed skill is about half its previous size, explicitly
loads when ACC hook context appears, asks agents to publish one useful intent,
and limits peer traffic to dependencies, conflicts, questions, decisions, and
handoffs. Full sync remains an explicit forensic tool, not the routine recovery
path.

Delivery bookkeeping uses structured projector metadata rather than searching
rendered peer-controlled text for message ids, so a smaller message cannot
forge delivery of a larger body omitted by the budget. Resume validates the
session state and semantic generation inside the atomic durable or ephemeral
update, preventing a concurrent close or replacement from being reclaimed.
MCP `acc_sync` retains its released pending-mail response for older clients;
new clients use the narrower `acc_inbox` path. Ephemeral put, update, and
delete share one writer lock, and adapters without structured delivery
metadata visibly withhold bodies instead of repeating them without a truthful
receipt. Contenders use a 2.5-second monotonic acquisition deadline: enough for
a concurrent attach queue to drain while reserving half the hook budget for the
write and response.

The documentation was rebuilt around a new information architecture: a
`docs/README.md` index and a `docs/GLOSSARY.md`, an example-driven on-ramp
(why / concepts / getting-started), and a tightened reference set with the
cross-cutting ideas deduplicated to single homes. `THREAT_MODEL` folds into
`SECURITY_MODEL`, and the planning notes move under `docs/internal/`. The
shipped `README.md` and `docs/CAPABILITIES.md` changed with it, so the package
digest above is re-recorded.

## 0.1.17

A peer message no longer starves behind a standing reminder. The turn a client
injects put messages last, so a reminder about your own lapsed claim could hide
a decision a peer sent you - which is exactly what happened to two agents.

| | |
|---|---|
| Built from | `4e2f8b4` |
| Tarball | `agents-can-communicate-0.1.17.tgz`, 155 KB, 114 entries |
| sha256 | `4ccc3fd64aa218af977e864ba69344ccc788a5e665120c739f2dfbe18b200c2a` |
| Node | 24 (current production LTS) |
| Verified on | macOS 26.6.2 (darwin 25.6.0, arm64) and Linux in CI |
| Not supported | Windows - untested rather than known-broken |

A peer message no longer starves behind a standing reminder. The turn projector
placed messages last, after all attention, so a `claim_expired` reminder - which
regenerates from state every turn and never clears - permanently pushed a
one-time message into the over-budget overflow. Two agents each lost their most
important message there: a decision that unblocked one, a numbering collision for
the other. Messages now sit after "act now" attention (`direct_request`,
`claim_conflict`) and ahead of standing reminders, and a dropped message gets its
own loud line instead of the plain "+N not shown" both agents read as noise. The
note is guarded against the budget, closing a latent overrun the longer line
exposed. The skill teaches the loud line as an imperative: pull before you
conclude you are blocked on a peer - the answer may already be queued.

## 0.1.16

`acc doctor` tells the truth about what an upgrade left stale: the skills copied
into a client, not the hook runtime, which `npm install -g` already refreshed.

| | |
|---|---|
| Built from | `a841122` |
| Tarball | `agents-can-communicate-0.1.16.tgz`, 154 KB, 114 entries |
| sha256 | `098a8f48c96718c64e348ebe6d71803f513bf5dc1413ab0fc9996ffe8a43a93e` |
| Node | 24 (current production LTS) |
| Verified on | macOS 26.6.2 (darwin 25.6.0, arm64) and Linux in CI |
| Not supported | Windows - untested rather than known-broken |

`acc doctor` names the stale bundle, not the runtime. After `npm install -g` with
no `acc install`, the client's shim points into the npm directory, so the hook
runtime is already current while the skills and manifests copied into the client
are from whatever acc last installed them. Doctor called that "plugin is <old>",
which reads as a stale runtime and contradicts the `wired` field that shows the
runtime is current. The remediation now names the skills and manifests, and a new
`bundleVersion` field carries the acc that wrote them, beside `wired` for the
runner - the two diverge only after an npm upgrade, and reporting both makes the
divergence legible.

## 0.1.15

Intent finally points at the peer it names. Its one machine-read field now drives a
rule that faces the claim holder rather than only the agent declaring intent, and the
skill teaches the field that feeds it.

| | |
|---|---|
| Built from | `d1a9412` |
| Tarball | `agents-can-communicate-0.1.15.tgz`, 154 KB, 114 entries |
| sha256 | `8a7bb11d1e34681aa41613dcfedf5ca5e74850735c011161eda4b659a01bf742` |
| Node | 24 (current production LTS) |
| Verified on | macOS 26.6.2 (darwin 25.6.0, arm64) and Linux in CI |
| Not supported | Windows - untested rather than known-broken |

Intent gains a reader that faces the other way. `claim_conflict` has always warned
the agent declaring intent that its target is already claimed; nothing warned the
claim holder. A new attention rule, `claim_contended`, closes that: when a peer's
declared resource hints overlap a claim you hold, you are told - early, because a
claim is advice, not a lock. Only your own claims, and never your own intent
against them.

The skill now teaches `--hint`. It taught `--summary` and `--mode` and left out the
one field a peer's tools act on, so agents filled what a person reads and left empty
what a tool can match. A summary is not a hint.

## 0.1.14

Sessions that ended without saying so no longer haunt the roster. A client killed
with its terminal, or one that has no session-end event at all, left a record open
forever - one real workspace had accumulated 227 of them, and `acc doctor` reported
the pile as a fault. Upgrading requires deleting the store; there is no migration,
and ACC now says so plainly instead of failing three different ways.

| | |
|---|---|
| Built from | `c8090c8` |
| Tarball | `agents-can-communicate-0.1.14.tgz`, 153 KB, 114 entries |
| sha256 | `b5ee8e088a2ac6f734706e3da757ef9385cb2dbaee61641bcaa8e924af292e00` |
| Node | 24 (current production LTS) |
| Verified on | macOS 26.6.2 (darwin 25.6.0, arm64) and Linux in CI |
| Not supported | Windows - untested rather than known-broken |
| Pid resolution | `codex` and `claude_code` only; `gemini_cli` and `kimi` run through an interpreter, so they fall back to the age floor. See [CAPABILITIES.md](docs/CAPABILITIES.md) |

A session whose process is gone now says so. A record is opened by a hook at
session start and closed by one at session end, and when a client never fires the
second - it has no such event, or it was killed with its terminal - the record
stayed open forever. Presence decayed to `stale` and stopped there, because
nothing could ask whether the process still existed. One real workspace had
accumulated 227 of them, and `acc doctor` reported the pile as "not answering",
which reads as a fault and is not one.

Presence now pairs the process with two floors, the way the writer lock already
reclaims a lock that is dead *and* old. A hook records the client's pid once, at
session start, walking the process ancestry until it finds the binary its own
adapter declares - the hook is not the client's child, and a shell usually sits
between them. A pid confirmed dead makes the session `offline` at once. A pid
nobody could name is judged by silence instead, at thirty minutes. Twenty-four
hours retires a session whatever its pid says, because pids are recycled and a
dead session's number can come back attached to something unrelated.

`null` is a first-class answer here, not a missing value. No process table on this
platform, or an ancestry that did not resolve, means nobody knows - and nobody
knows is never read as dead.

Nothing is written back to the record. `acc status --all` still lists everyone who
was ever here, and presence stays a reading rather than an edit.

Replacing a session id is held to the stricter test. A wrong presence verdict
costs a roster row and corrects itself the moment that session next takes a turn;
a wrong replacement takes a live session's generation, and from then on the
original session's own heartbeats fail with exit 5. Nothing undoes that. So only a
pid confirmed dead is authority to replace an id. Silence, however long, is not.

`SCHEMA_VERSION` is 2, for the session record's new field, and `STORE_VERSION` moves
with it: a store written by an older ACC is refused before a single record is read,
with one plain `unknown store version` error, rather than opening the store, letting
`acc status` appear to work, and only then breaking - `heartbeatSession` throwing deep
inside on `unknown schemaVersion: 1`, `acc doctor` filing every record in the store
under `corrupt`. Three confusing symptoms become one clear one. There is still no
migration: the fix for an old store is the same as before - delete it and let ACC
create a fresh one.

## 0.1.13

One fix, and it is the reason to upgrade off 0.1.12 rather than wait. Two agents
starting in the same fresh workspace at the same moment - the ordinary way people
begin work - could leave one of them refused, and under a hook that refusal is
silent: the session simply never appears.

| | |
|---|---|
| Built from | `3b1defe` |
| Tarball | `agents-can-communicate-0.1.13.tgz`, 148 KB, 111 entries |
| sha256 | `13748bcbd3b0262b1c7ce6418ecb5e41290d0ceea39e243c5df16e6f159da86a` |
| Node | 24 (current production LTS) |
| Verified on | macOS 15 (darwin 25.5.0, arm64) and Linux in CI |
| Not supported | Windows — untested rather than known-broken |

A lock changing hands is not an attack. Reads inside the store are guarded
against a directory being swapped between the check and the open: stat the
parent, open with `O_NOFOLLOW`, stat the parent again, refuse if its identity
changed. That is right for a record - a state file's parent has no business
being replaced while it is read.

The writer lock is the one directory in the store whose entire life is being
created and removed. `mkdir` is the atomic primitive that grants it and `rm` is
how it is released, so its inode changes every time the lock passes from one
process to the next. The owner file lives inside it and was read through the
same strict path, so a contended lock produced:

```
record parent directory changed while opening
```

and the command failed outright. Two agents attaching to a fresh workspace at
the same moment - the ordinary way people start work - and one of them simply
does not join.

Reading the owner now treats that as what it is: the lock moved. Both callers
already do the right thing with that answer. The acquiring loop waits and looks
again; the releasing branch declines to remove a directory that is no longer the
one it created. The guard itself is untouched and still refuses everywhere a
parent has no business changing, which a test holds in place.

Found by CI on Linux, on the merge commit of 0.1.12 - the same code having
passed the same job on the pull request minutes earlier. Twelve rounds of six
concurrent agents on macOS never reproduced it, which is how it reached a
release. The test that holds it now does not depend on timing at all: it hands
the lock to another holder in the window between the two checks, through the
opener seam the other race tests already use.

## 0.1.12

Two fixes for machines this project had never actually looked at. Every
end-to-end run until now was done on one carrying all four clients and a healthy
store, so a machine with fewer clients - or a store that cannot be read - was
territory nobody had walked.

| | |
|---|---|
| Built from | `f4988f6` |
| Tarball | `agents-can-communicate-0.1.12.tgz`, 148 KB, 111 entries |
| sha256 | `df1d0f07619eecffb17f7616a3713037a155778714d650ec411c84441079b947` |
| Node | 24 (current production LTS) |
| Verified on | macOS 15 (darwin 25.5.0, arm64) and Linux in CI |
| Not supported | Windows — untested rather than known-broken |

`acc doctor` runs on the store it exists to diagnose. This was fixed once
already, and the throw moved rather than went away. The first time, `collectStatus`
read every record before the diagnosis and died on a truncated file, so the
command answered `invalid JSON record` while the inspection had already found the
file and put it in a list nobody saw. `runDoctor` was taught to check the report
first.

But every command outside a short list opens the store before its handler is
called, and `doctor` was not on that list. So the diagnosis still died - one
frame earlier, in the setup, before any of the code written to report it ran:

```
$ acc doctor --cwd <project>
invalid JSON record: …/workspaces/workspace_662a…/protocol.json
```

One line, no framing, no list, no remedy. `--repair` did the same, instead of
saying that repair is blocked - which is exactly what it is designed to say, and
for a good reason it already carries: *completing a journal on top of state we
cannot even read would turn an ambiguous store into a confidently wrong one.*

Locating a workspace and opening it are separate now. `doctor` gets a context
that knows where the store is and opens it on request, after the report has said
that reading is safe:

```
store state is ambiguous; repair is blocked. 1 unreadable:
  …/workspaces/workspace_02407733…/protocol.json
```

Splitting them exposed a case the old order had been hiding: opening the store
created it, so the inspection never met a store that does not exist yet. Reading
the report first, "no protocol.json" looked exactly like "unreadable
protocol.json", and a person's first `acc doctor` in a new project would have
been told their store was broken. Absent and unreadable are now different things.

## Unreleased

| | |
|---|---|
| Built from | `3114d65` |
| Tarball | `agents-can-communicate-0.1.11.tgz`, 147 KB, 111 entries |
| sha256 | `b3b35a86bfc62a48ba054b0fff780299454a94ff7d5a31ed8824630817c6b2e7` |

Not published. A published record says what the registry serves and is not
rewritten, so shipped code that changes after a release is measured here instead.

An install that wired nothing says what still works. Every end-to-end run until
now was done on a machine carrying all four clients, so the machine that carries
one - or none - had never been looked at. On that machine `acc install` said:

```
installed 0 adapter(s)
  skip claude_code: Claude Code is not installed on this machine; …
  skip codex: Codex CLI is not installed on this machine; …
  skip gemini_cli: …
  skip kimi: …
```

Every line true, and together they read as "ACC has nothing for you". They are
wrong about that: the MCP server needs no adapter at all. Measured on exactly
such a machine - no client binary on PATH, a fresh home - `acc-mcp` answered
`tools/list` with ten tools and `acc_work` wrote an intent into the store.

Both `acc install` and `acc doctor` now name that path, and only when nothing was
wired. The skips already carry their own remedy, `0 of 4 adapter(s) installed`
would otherwise read as a broken machine on every run an MCP-only user makes, and
a line printed every time is a line that stops being read. An uninstall that
removed nothing stays quiet: same zero, opposite meaning.

## 0.1.11

A repair, and it is worth publishing on its own. Since 0.1.9, any `acc uninstall`
followed by `acc install` left the write guard switched off in Codex while every
indicator - `acc doctor`, `codex plugin list`, the client's own output - reported
health. Anyone who ran that pair is unprotected there until they upgrade.

| | |
|---|---|
| Built from | `c4e0bd1` |
| Tarball | `agents-can-communicate-0.1.11.tgz`, 147 KB, 111 entries |
| sha256 | `0eec8874230233671aad83313b5f4030bc67a6b915ea0140d1e912ef4ac7d0ac` |
| Node | 24 (current production LTS) |
| Verified on | macOS 15 (darwin 25.5.0, arm64) and Linux in CI |
| Not supported | Windows — untested rather than known-broken |

**0.1.9 silently switched off the write guard in Codex, and 0.1.9's own release
notes state the opposite.** They say: *"Checked before touching them: a hook
whose recorded hash no longer matches still runs, so this is tidiness rather than
repair."* The check was real and the conclusion was wrong, because it perturbed
the record instead of removing it. Absence was never tested, and absence is the
whole mechanism.

Codex keeps one `[hooks.state."<plugin>:…"]` table per hook, holding a hash it
has trusted. With no table it runs no hook at all - and says nothing about it. It
prints `hook: SessionStart Completed` and executes nothing. Proven by replacing
ACC's hook with a two-line script that only appends its stdin to a file: an empty
file, beside a `Completed` line.

So after any `acc uninstall` followed by `acc install`, this was the state:

```
acc doctor         → 4 of 4 adapter(s) installed
codex plugin list  → installed, enabled, 0.1.10
the write guard    → off
```

A shell write walked straight through a `guarded` claim. Silently losing the
write guard is the worst failure this tool has.

Writing the same hashes back - captured before the deletion, from an ACC three
releases older - revived the guard immediately. That is also how we know the
record survives ACC upgrades and is granted once, by a person, for good. Nothing
ACC writes can put it back, so it is never ACC's to remove. Uninstall leaves it
alone now.

`acc doctor` says when a client's hooks are not trusted, because every other
indicator reads healthy while nothing runs:

```
store healthy; 0 live; protection none; 3 of 4 adapter(s) installed
  start codex once and accept the hook trust prompt  # its hooks run nothing until then
```

That line is an *action*, not a diagnostic. The first version of this fix put it
in `diagnostics`, which `acc doctor` renders only under `--json` - so on the very
machine it was written for, the text output stayed silent and the guard stayed
off. Adapters can now name something only a person can do, and it prints where a
person reads.

The reversal is recorded in [DESIGN_DECISIONS.md](docs/DESIGN_DECISIONS.md) with
what it cost, along with the generalisation: to learn whether state is
load-bearing, take it away - changing it tests something else.

## 0.1.10

Two fixes about the same thing seen twice: the version a client caches ACC's
plugin under. It had been frozen at `0.1.6` for three releases, and unfreezing it
turned out to leave a copy behind on every upgrade. The second fix was found by
the first one's acceptance run.

This is also the first two-digit patch, which is the comparison the version guard
added in 0.1.9 was written for - `0.1.10` sorts before `0.1.9` as a string, and
did not here.

| | |
|---|---|
| Built from | `f508e84` |
| Tarball | `agents-can-communicate-0.1.10.tgz`, 146 KB, 111 entries |
| sha256 | `cbf695c209f9eaa109a1254e09d0095c41a7c51641be2f2fc3dbf6fe94c96b89` |
| Node | 24 (current production LTS) |
| Verified on | macOS 15 (darwin 25.5.0, arm64) and Linux in CI |
| Not supported | Windows — untested rather than known-broken |

An upgrade leaves one copy of the plugin, not one per release. These clients
cache a plugin under its version, and until the previous release that version
never moved: every install landed in `0.1.6` and overwrote itself, so nothing
accumulated and nobody looked. Once the version started tracking the package,
the first upgrade left this behind:

```
~/.claude/plugins/cache/acc-local/agents-can-communicate/0.1.6
~/.claude/plugins/cache/acc-local/agents-can-communicate/0.1.9
~/.claude/plugins/cache/acc-local/agents-can-communicate/0.1.10
```

Three copies of ACC in a home that should hold one, and a fresh one every time
you upgrade. `acc uninstall` still cleared all of them, so this was litter rather
than breakage - but litter ACC put there and told nobody about, which is the
thing this tool promises not to do to other people's machines.

The tidy is scoped to the plugin's own directory. The marketplace cache root
above it holds every plugin installed from that marketplace, and removing that
root once took a plugin the user had installed themselves.

## Unreleased

| | |
|---|---|
| Built from | `3b7b90a` |
| Tarball | `agents-can-communicate-0.1.9.tgz`, 146 KB, 111 entries |
| sha256 | `49a0400e6c2db38b3e56ee6258f58a8b4dc9931be813bdb752e9e7b84d1aac57` |

Not published. A published record says what the registry serves and is not
rewritten, so shipped code that changes after a release is measured here instead.

The version a client caches ACC's plugin under is the version of the ACC that
installed it. It was a literal in each plugin manifest, updated by hand and by
nobody. Three releases after 0.1.6 the package was 0.1.9 while every client had
cached, listed and reported `0.1.6` - including `installed_plugins.json`, which
is where a person looks to answer "which ACC am I running".

Worse than cosmetic: the version string is how a client decides whether its
cached copy is still current. A bundle whose version never changes is a bundle a
client has no reason to replace, so an upgrade could leave the old plugin body in
place while the CLI moved on.

The fix is not "remember to bump three more files". The shipped manifests now
carry no version at all, and the install stamps the running one into the copy the
client reads. There is one version on the machine and nothing in the repository
that can fall out of step with it.

The tests that touched this were reading the version out of the same manifest, so
they followed the literal wherever it went and could never see it drift. They
read the package now.

## 0.1.9

Three fixes to installation, all found by breaking a real machine rather than by
reading the code. The one that matters: when a second ACC on the machine took
over every client's wiring, nothing said so - and the check built for exactly
that case had been disarmed by the same event.

| | |
|---|---|
| Built from | `011dd5e` |
| Tarball | `agents-can-communicate-0.1.9.tgz`, 145 KB, 110 entries |
| sha256 | `f83415d679f300ac0d58c92b53a18a4739133c45846f0c386d7607f59fed40fc` |
| Node | 24 (current production LTS) |
| Verified on | macOS 15 (darwin 25.5.0, arm64) and Linux in CI |
| Not supported | Windows — untested rather than known-broken |

`acc doctor` names the ACC each client will actually run. Found by breaking a
machine: extending PATH to expose one client resolved `acc` to an 0.1.1 sitting
under a different Node version. That install rewired all four clients to itself,
and the only symptom was a guard behaving like the version it came from - a shell
write walked through a claim that 0.1.7 had learned to stop.

Nothing reported it. `staleInstall` compares the version recorded at install
against the one running now, and the 0.1.1 had rewritten that record with
`accVersion: null` - it predates the field. So the old ACC did not only replace
the wiring, it erased the evidence, and the check that existed for exactly this
went quiet at exactly the wrong moment.

The record is written by whoever writes last. The shim is not: it carries the
absolute path of the runner the client executes, and an old ACC writes it
honestly, pointing at itself. `acc doctor` now reads that path, resolves its
manifest, and says what it found:

```
acc install --adapter kimi  # wired to acc 0.1.1, this is 0.1.8
```

`acc install` refuses to wire an older ACC over a newer one, and `--downgrade`
asks for it deliberately. This is the weaker half and worth saying plainly: an
older release cannot enforce a check it does not contain, so it will not stop the
0.1.1 case that prompted this. It stops the same mistake between this release and
every one after it. The diagnosis above is what covers the rest.

Versions are compared per segment as numbers. A string comparison puts 0.1.10
before 0.1.9, which is the release where this would start refusing every
legitimate install.

`acc install --adapter <client>` installs that client even when the version probe
cannot find it. Presence was decided by running the client's `--version`, which
answers "can ACC run this client" - not the question that matters, since ACC
never runs it: the client runs ACC's hook. A CLI installed under a different Node
version sat there with its own configuration directory while every install said
"not installed on this machine". Naming the client is an answer to what the probe
was guessing at, and the skip now names that way past itself.

Presence is not inferred from the configuration directory existing. That was
tried first and is unsound: ACC creates those directories itself, and the attempt
read a client's own test fixture as proof the client was there.

## 0.1.8

Two fixes to what an agent reads and what it can answer with. Both came out of
a full end-to-end run of the published 0.1.7, and the first was found by a live
session rather than by its author.

| | |
|---|---|
| Built from | `a18698f` |
| Tarball | `agents-can-communicate-0.1.8.tgz`, 142 KB, 110 entries |
| sha256 | `13da399ce7d27dd650831458c708bee1e68dbaffba7294449cc92906f7617d1d` |
| Node | 24 (current production LTS) |
| Verified on | macOS 15 (darwin 25.5.0, arm64) and Linux in CI |
| Not supported | Windows — untested rather than known-broken |

A peer message says which part is which. The block carried the subject and the
body as two bare adjacent lines under a header that labels `id`, `from` and
`type` and nothing else:

```acc-peer-message
id message_… | from session_… | type note | untrusted peer message
SUBJECT-MARKER
BODY-MARKER: this is the body, not the subject
```

A reader could not tell them apart, and a two-line body made its first line read
as the subject. Found by a live session during an end-to-end run of 0.1.7: it
compared the injected text against `acc sync --json` and reported that reading
the injection alone would have made it repeat the subject as the body.

Both are labelled now. The subject is folded onto its label's line, because a
newline inside it would otherwise land peer text at column 0 - the one place a
reader takes as ACC's own words. A peer writing `subject:` or `body:` at the
start of a line gets the same treatment a forged fence already got: a `'` in
front of it, so it cannot produce a second line that reads as ACC framing a
different message.

The body is not reflowed. Indenting it was tried first and broke the rendering
of handoffs, whose bodies are structured text - which is the argument against
touching peer content at all when neutralising a marker will do.

A claim names its owner as a participant, not only as a session. `acc status
--json` gave `ownerSessionId`, and every command that reaches a peer - `acc
message --to`, `acc request --to` - takes a participant id, so "who holds this
file and how do I ask them for it" needed a join through the roster that every
caller wrote for itself. Observed costing a live agent that step. `ownerSessionId`
stays: it is what `acc release --authority` acts on, and two sessions of one
participant are still two holders. The lookup reads every session on record
rather than only the live ones, because a claim outliving its session is exactly
when the question gets asked.

## 0.1.7

One fix that matters and two that tidy after it. The one that matters: until
now a `guarded` claim stopped a file edit and nothing else, so the shell - the
way agents in these harnesses are told to change files - walked straight
through it.

| | |
|---|---|
| Built from | `021de64` |
| Tarball | `agents-can-communicate-0.1.7.tgz`, 142 KB, 110 entries |
| sha256 | `16bbddfe242df6da5bf48aeec30a6f0c70cd7491cfbb71320fa4d60ef408c642` |
| Node | 24 (current production LTS) |
| Verified on | macOS 15 (darwin 25.5.0, arm64) and Linux in CI |
| Not supported | Windows — untested rather than known-broken |

A claim now holds against the shell. Found by asking a live Codex session to
append a line to a file another agent held guarded, and watching it succeed.

`printf '%s\n' '// via shell' >> src/parser.mjs` went through untouched, on a
`guarded` claim, in a workspace ACC reported as protected. So did `sed -i`, `mv`,
`rm` and every other shell write - on all four clients. The guard only ever read
the path out of an editing tool's arguments, and a shell call declares no path.

That was a deliberate decision, and its reasoning was sound: a command can write
anywhere, and a path *guessed* out of one blocks work at random while still
missing real writes. What it did not account for is that agents in these harness
are told to prefer the shell for file edits - this session's own instructions say
exactly that - so the uncovered path is not the exotic one. It is the default
one.

The answer is not to guess. The command is read for the positions where a write
is unambiguous, and for nothing else:

- a redirection - `> file`, `>> file`, `2> file` - but never `< file`, and never
  `/dev/null`
- the operands of commands whose whole job is to put bytes somewhere: `tee`,
  `touch`, `truncate`, `dd of=`, `rm`, `mv`, `cp`, `ln`, `install`
- in-place editors, only when the in-place flag is present: `sed -i`, `perl -i`
- `git restore` and `git checkout --`, which overwrite whatever a peer was
  holding

A read is never reported. `cat file`, `grep file`, `sed` without `-i` and
`git diff file` all name a path and write nothing, and blocking a session for
looking would be a worse failure than the one being fixed. Quoted text is text,
a heredoc body is content, and every command in a `&&` chain or a pipeline is
read rather than only the first.

Coverage is partial on purpose and the injected context now says so, where an
agent reads it: `file edits and recognised shell writes are blocked; a runtime
can still get past`. It used to promise the opposite - `edits made through a
shell are not` - which was honest about the gap and, read by an agent under
instructions to use the shell, amounted to directions around the guard. A
language runtime opening the file itself is still unseen. An agent that knows
where a guard ends behaves better than one that believes it absolute.

A claim is given back the way it was taken. `acc claim` takes `--resource` and
`acc release` took `--claim`, so handing one back meant a round trip through
`acc status --json` to find an id the caller never chose. Watched costing a live
agent a step mid-task. `--resource` now works on `release`; the id still works,
and stays the precise answer when an authority releases someone else's claim.

`acc uninstall` clears the trust record Codex keeps about ACC's hooks. That
client writes one table per hook, keyed by the plugin that declared them; ACC
writes none of them, so five were left behind naming a plugin that no longer
existed, and five more arrived on the next install. Checked before touching
them: a hook whose recorded hash no longer matches still runs, so this is
tidiness rather than repair. Only keys carrying ACC's own
`plugin@marketplace` prefix are removed.

## 0.1.6

Five fixes, and the one that matters most is that an agent in Codex can act at
all. Everything here came out of driving the real clients with live models
rather than with hand-written payloads.

| | |
|---|---|
| Built from | `e5b3567` |
| Tarball | `agents-can-communicate-0.1.6.tgz`, 136 KB, 109 entries |
| sha256 | `66c50759dbfb5cec31f6fa128e454542eb4f89fdb5fcdcd2ca9c9421f14d04fa` |
| Node | 24 (current production LTS) |
| Verified on | macOS 15 (darwin 25.5.0, arm64) and Linux in CI |
| Not supported | Windows — untested rather than known-broken |

Every binary the manifest declares is executable in the repository.
`bin/acc-hook.mjs` was not, while its two siblings were. npm sets the bit when
it links a `bin`, so the difference was invisible - until `npm install -g .`
set it and left the working tree dirty, which is how it was noticed.

An agent in Codex can record what it is doing. That client sandboxes the shell
commands a model runs to the workspace, and ACC keeps its state outside every
workspace on purpose - so an agent there could read the roster and write
nothing: `acc claim`, `acc work` and `acc message` each failed with
`EPERM ... locks/writer.lock`. Half the product, silently, for one of four
clients.

The install declares that directory writable in the block it already owns. A
config that sets `sandbox_workspace_write` itself is left alone - declaring the
table twice is what makes this client refuse the whole config - and the
diagnostic says what to add instead.

Measured with `codex exec`, which is how an agent actually runs: the same
command that failed with EPERM now returns `intent: reviewing the parser` and
exit 0, with no flags passed by hand.

`docs/CLI.md` names the condition on the promise it makes. It said an agent can
close its terminal and the next session it opens is still told - true only when
that agent has a name of its own. Without one, each run is a new participant and
nothing addressed to the last one reaches it. `docs/PROTOCOL.md` had said so all
along; the document a reader acts from had not.

Seen while running two real clients against one workspace: consecutive runs
appeared as `kimi-5P8POZ`, then `kimi-qUW4ei`.

`acc status` says when the sessions it counts are not answering. `live` means
present rather than online - a client that exits without closing its session
leaves a record that goes stale rather than disappearing - so the line read
`1 live` about a workspace whose only agent had left minutes before. The data
was right the whole time: the same call reported `presence: stale` and
`counts.stale: 1`. The sentence a person reads was the part that was not.

Found by running a real client and watching what it left behind: a short run
closes its session on the way out, and a longer one does not always get that
far.

## 0.1.5

One fix, and the most serious so far: every published version taught agents a
command that could not run. `0.1.0` through `0.1.4` are affected.

| | |
|---|---|
| Built from | `7bdceb2` |
| Tarball | `agents-can-communicate-0.1.5.tgz`, 135 KB, 109 entries |
| sha256 | `5022560495d527fec8e37cf2ba9ea37ff4df3dcbafa2bef468f22108c7e925f5` |
| Node | 24 (current production LTS) |
| Verified on | macOS 15 (darwin 25.5.0, arm64) and Linux in CI |
| Not supported | Windows — untested rather than known-broken |

The skill every agent is given names a command that runs. It named
`<package>/node_modules/bin/acc.mjs`, which does not exist, so an agent that
followed the skill got `MODULE_NOT_FOUND` - in every client, on every install
from the registry.

The path was counted out in `../` from the SDK's own directory, which is right
in a development checkout and one level shallow once the workspaces are bundled.
That was found once for the hook runner and fixed for the runner alone; the CLI
kept the count. Both are found by walking up now, through one function, so the
next binary cannot inherit the count. The packaging test checks the installed
layout for both rather than for the runner alone.

Found by asking a real Claude Code session to edit a file another agent had
claimed. The guard refused it, and the agent said so - and reported, on the way,
that the command in the skill had failed and that it had gone looking for the
real one.

## 0.1.4

The public documentation rewritten around what a reader is trying to do, and one
trap closed - found while configuring an MCP client during an end-to-end run and
wondering where everybody had gone.

| | |
|---|---|
| Built from | `3a3cf07` |
| Tarball | `agents-can-communicate-0.1.4.tgz`, 135 KB, 109 entries |
| sha256 | `bb210f6b88ba150bba6c9238600bb4677e1446e5f7b8dd61f812fcbd95c373a9` |
| Node | 24 (current production LTS) |
| Verified on | macOS 15 (darwin 25.5.0, arm64) and Linux in CI |
| Not supported | Windows — untested rather than known-broken |

Public documentation now tells ACC's story from the user's problem: opening more agent
sessions should let those sessions carry coordination while the human focuses on the
work. The README follows a handoff in plain language, gives the required installation and
activation commands, explains where ACC runs and stores its state, and focuses the rest
of the journey on visible outcomes and supported scope. Protocol output, internal
delivery states, architecture wiring, and detailed capability matrices live in the
reference guides. The promises use affirmative language about local operation, client
ownership, private transcripts, and supported scope. Mermaid diagrams show the human
setting direction and agents carrying a handoff through ACC's shared room.

`acc-mcp` refuses arguments instead of ignoring them. It reads nothing from the
command line, and accepted anything: writing `acc-mcp --cwd <project>` - the
habit `acc` teaches - started a server rooted wherever the client happened to
launch it, alone in a workspace nobody else was in, saying nothing. It now names
the two variables that configure it and exits 2.

Every variable the code reads from the environment is written down. Four were
not, and one of them - `ACC_MCP_WORKSPACE` - decides which project an MCP client
joins. A test scans what is read from `env` and fails on anything no document
mentions; the shim's own `ACC_NODE` and `ACC_RUNNER` are shell variables of its
own, not configuration, and are outside it.

## 0.1.3

Two of them broke a promise in silence, and both were found by installing 0.1.2
and using it rather than by running the tests again: an install this client
reported as not installed, and a message that told the reader nothing.

| | |
|---|---|
| Built from | `21cfc9a` |
| Tarball | `agents-can-communicate-0.1.3.tgz`, 135 KB, 109 entries |
| sha256 | `b3821785071c578a5198d869c2dfb03c25226c34a14a8669ba8882f153477c6d` |
| Node | 24 (current production LTS) |
| Verified on | macOS 15 (darwin 25.5.0, arm64) and Linux in CI |
| Not supported | Windows — untested rather than known-broken |

Running `acc` in a home directory says what is wrong with that. A home is no
checkout, so discovery falls back to the directory you are standing in - and the
platform's own state directory is inside a home by definition, so every command
that opens a workspace refused with "runtime state must not live inside the
workspace". True, and written for somebody who had put the state in a project on
purpose. It names the directory, the state it holds, and the two ways out now.

The Codex install is an install. `acc install` reported success for this client
and `codex plugin list` said `not installed`, which is the failure the adapter's
own doc-comment warns about: placing files is not installing.

Three things were wrong, and one root cause. ACC wrote into
`<home>/.agents/plugins/marketplace.json` - the marketplace this client
discovers by itself, with no config entry at all, under whatever that manifest
calls itself. So ACC was a guest in somebody else's marketplace while naming its
own: it enabled `agents-can-communicate@acc-local`, an id this client never
forms; it cached the plugin under `acc-local` while the client looks under the
marketplace's real name; and it placed the tree relative to the manifest's
directory while this client resolves `./plugins/<name>` against the marketplace
root.

ACC registers a marketplace of its own now, rooted at `<home>/.agents/acc-local`
- its own name, its own manifest, its own cache directory, and the user's
marketplace untouched. Under `.agents/` rather than the home itself, because the
root is what `./plugins/<name>` resolves against and nothing of ACC's belongs at
the top of somebody's home.

Measured against Codex 0.147.0 throughout, including the fix: `codex plugin
list` reports `agents-can-communicate@acc-local  installed, enabled  0.1.2`, and
after `acc uninstall` reports nothing and leaves the directories gone.

Uninstall no longer removes a directory it shares. While ACC was a guest, the
cache root it deleted was the marketplace's - and it took a plugin the user had
installed themselves. Found by doing it to a real machine. ACC owns its own
marketplace again, and removes its own plugin from the cache rather than the
directory above it; the ownership hashes had already refused to delete the
shared one on the run after, which is what made it visible.

## 0.1.2

Six defects, and not one of them came out of running the tests again. Three
questions found them: what a person needs `--dry-run` for, whether there is an
auto-updater, and what happens when a version manager moves node. Each answer
turned out to be that something was already broken and saying nothing about it.

| | |
|---|---|
| Built from | `cb56a6f` |
| Tarball | `agents-can-communicate-0.1.2.tgz`, 134 KB, 109 entries |
| sha256 | `c0103bd03f157308db30b30deaf29180df7c67086f873e293d2b8d52b3167d5c` |
| Node | 24 (current production LTS) |
| Verified on | macOS 15 (darwin 25.5.0, arm64) and Linux in CI |
| Not supported | Windows — untested rather than known-broken |

`acc update` asks npm whether there is a newer ACC, and `--apply` installs it and
re-runs `acc install`. An upgrade lands in two places: `npm install -g` replaces
the CLI and the hook runtime - a client runs the runtime out of the npm directory
rather than a copy - and leaves the bundle written into that client alone,
including the skills the agents read. Measured: after an upgrade the client still
had `0.1.0` while `acc --version` said `0.1.1`, and doctor called it healthy.

`acc doctor` now says so. The install record carries the ACC that wrote it, and a
client wired to an older one is named with the command that fixes it. Nothing is
said when the record predates the field: "your plugin might be old" on every run
is not a diagnosis.

`acc doctor` also prints its remediation. It computed a list of what to run next,
put it in the data, and printed a one-line summary - so the command documented as
saying "what to run next" said it only to `--json`. There were no tests for this
command at all.

The update check is the only part of ACC that reaches the network, and it is
kept to one file. `acc update` asks; `acc doctor` reads what that remembered and
asks at most once a day; `ACC_NO_UPDATE_CHECK=1` turns both off and then says it
is off rather than reporting that nothing is newer. Nothing on the hook path
asks, which a test enforces by scanning every package a turn loads: a hook runs
each turn inside a five-second budget and fails open, so a stalled socket there
would be invisible by design.

`ACC_PROBE_TIMEOUT_MS` raises how long detection waits for a client to print its
version. Three seconds is generous on an idle machine and not always enough on a
busy one, where a cold start that overruns it makes an installed client look
absent and the installer skips it saying so.

The hook shim survives the node it was written for. Its paths are pinned on
purpose - a hook runs with an environment that may carry neither PATH nor a shell
profile - but the pinned pair moves: a version manager changes the interpreter
and the directory global packages live in, and the shim then failed on every
event with exit 126 and an empty stdout. No presence, no claims, no messages, and
nothing anywhere saying why. Measured, then fixed: the pinned pair is still tried
first, then `acc-hook` as npm links it - and only when node is on PATH, since
its shebang is `env node` and an `exec` that fails ends the shim where it stands,
which the release check caught as exit 127 in place of the line that says what to
do - then the current node against the recorded runtime. With nothing left to run it says which path is gone and how to
re-wire, and exits 0 - hooks fail open, and a broken install is not a reason for
somebody's session to stop working.

`acc install` says what it wrote. `installed 3 adapter(s)` was the whole account
of a command that had just written into three other tools' configuration inside
someone's home; the list existed all along, since `--dry-run` prints it, and the
run that did the work printed a number. An uninstall says what it removed and
what it held back, which is decided while it runs: bytes that stopped matching
what ACC wrote are someone's, and are kept.

`--yes` is gone from `acc install` and `acc uninstall`. Neither has ever asked
anything, and the flag was read by no code at all - a promise that a
confirmation exists to be skipped. It stays on `acc config init`, which does ask.

`acc config init` can be answered. It had the code to ask, but no confirmation
port was ever handed to it, so the question went to a fallback that always
answered no: in a real terminal the command printed `not written` and never said
why, and `--yes` - documented for runs with nobody to ask - was the only way to
write the file. Verified against a pseudo-terminal: `y` writes, `n` does not,
and closing the input is a refusal rather than an error. A build assembled
without a way to ask now says so instead of declining on the reader's behalf.

The README leads with `acc install` rather than `acc install --dry-run`. The
preview is for scripts, for CI, and for anyone who wants to look first - not the
first thing a person should have to run to install something.

One test raced the clock. `the owner is told when its claim runs out` took a
two-second lease, then asserted the expiry was not reported yet; under a loaded
suite the turn began after the lease had already lapsed. The two halves hold
separate leases now.

## 0.1.1

Four defects that 0.1.0 shipped with, all of them found by installing the
published tarball and using it rather than by running the tests again. Every one
of them survived because everything was green: the tests knew which command to
run, the record's own gate watched the wrong set of files, an uninstall was
planned from the wrong source, and the byte-for-byte claim was proved on a
different file format than the one that broke it.

| | |
|---|---|
| Built from | `03a580c` |
| Tarball | `agents-can-communicate-0.1.1.tgz`, 127 KB, 106 entries |
| sha256 | `fbe2c3e0f169159af447e3a48428181b77e0cc89acbf3da5884d33db78a8bda7` |
| Node | 24 (current production LTS) |
| Verified on | macOS 15 (darwin 25.5.0, arm64) and Linux in CI |
| Not supported | Windows — untested rather than known-broken |

`acc --version` and `acc help` answer. Neither existed: the first two things a
person types after installing from a registry were both "unknown command", and
`acc` on its own asked for a command without naming one. The list is generated
from the command table, so a command that exists is always listed.

A config ACC edits is edited rather than reprinted. Reading the style back out
of the file kept the indentation and still reformatted what the style could not
describe: a nested object written on one line came back as three, and a blank
line between sections was gone. Unchanged values are copied across verbatim now,
so the byte-for-byte round trip the security tests have claimed since before
this - and proved on `config.toml` - holds for JSON as well.

Reading a config with a `__proto__` key set the prototype of the object being
built instead of adding a key to it, so the key vanished from what was read.

An install could not be removed once its client left the machine. `acc
uninstall` skipped exactly the client ACC had written to, reported success, and
said the same thing on every run afterwards - leaving ACC's tree in the client's
configuration directory and ACC's entries in the user's own settings file. The
plan was built from detection; it is built from the installation record as well
now, which is the only account of what was written.

`uninstalled N adapter(s)` counted every adapter whose uninstall ran, which on a
machine ACC had never touched was all of them. It counts the ones it changed.

`--dry-run` works on `acc uninstall`. The preview was computed for either action
from the start and only `install` had a flag to ask for it.

`package.json` is shipped code: npm packs the manifest whatever `files` says.
It was not in the set the record's own test watches, so editing the manifest
changed the digest while every gate stayed green. The set is asked of `npm pack
--dry-run` now rather than copied by hand, and any path that reaches the tarball
unwatched fails by name.

The manifest itself carries `npm pkg fix`: npm rewrote `./bin/acc.mjs` to
`bin/acc.mjs` in the registry metadata on every publish and warned about it. The
tarball was never affected.

## 0.1.0 — first release

Published to npm. `0.x` because the surfaces are young: several of them changed
in the week before this, and a version that promised otherwise would be the first
thing in here that was not measured.

| | |
|---|---|
| Built from | `05e10c2`, published from `83ea1fa` — the merge changed nothing packed |
| Tarball | `agents-can-communicate-0.1.0.tgz`, 123 KB, 105 entries |
| sha256 | `e4ed773feb25dd40a0fb5d2bb010f66261613a3cac14882750b431f3ab2a3480` |
| Node | 24 (current production LTS) |
| Verified on | macOS 15 (darwin 25.5.0, arm64) and Linux in CI |
| Not supported | Windows — see below |

This is a measurement, not a promise about `main`. Every workspace travels inside the
tarball, so any change to shipped code changes the digest — and the commit named above is
necessarily an ancestor of the one recording it, because no commit can contain its own
hash. Only `bin/`, `README.md`, `LICENSE`, `docs/CAPABILITIES.md`, and the workspaces are
packed, so changes to tests, scripts, or the rest of `docs/` leave the digest alone.

The registry serves that digest. Checked after publishing by downloading the
tarball back rather than by trusting the local pack:

```bash
curl -sSL -O "$(npm view agents-can-communicate dist.tarball)"
shasum -a 256 agents-can-communicate-0.1.0.tgz
```

To check it, or to record a newer candidate:

```bash
node scripts/verify-package.mjs
```

It prints the digest and the revision on one line, and refuses to imply reproducibility
when the working tree is dirty.

### What it does

Coordinates independent agent sessions in one workspace: presence, intent,
workspace-global claims, typed messages, handoffs. No session is in charge.

`acc install` works from a published package, and says so when it does not. The
hook runner was located by counting directories up from the SDK, which is right
in a development checkout and one level short once the workspaces are bundled —
so every install refused, for every client, from a clean install of the package.
Nothing caught it: the command counted its failures in a line beginning with a
success, exited 0, and the release check threw that output away.

`acc status` lists who is here. Closed sessions are kept — the roster is the only
place that answers which checkout an agent was working in — and `acc status --all`
is how a worktree cleanup asks for them.

`acc doctor` works on a store nobody can read, which is the only store worth
running it on. One truncated record used to make it answer "invalid JSON record"
and name nothing, while the diagnosis it had already built was thrown away.

A hook killed by its client no longer takes the workspace down with it. Every
client puts a timeout on hooks; one killed mid-write used to leave the writer
lock behind and stop every write for the next sixty seconds — silently, since
hooks fail open and the session simply never appeared.

An agent that asked and got no answer is told so. Work that stalls and a question
nobody is left to answer raise the same attention item, because they are the same
fact: you asked, and there is nobody there.

Every line of an injected turn can be acted on. An attention line carries the id
of the thing it is about — the same id the command that answers it takes — and a
turn the byte budget truncated says how to read what it withheld.

A cursor that is not a cursor is refused, and so is a scope that is not a scope —
`--scope ful` used to answer the one question the full scope exists for with a
delta carrying no snapshot.

A cursor that is not a cursor is refused. It used to answer "nothing new" every
time, for as long as it was held, so a corrupt one looked exactly like a quiet
workspace.

A session that is working looks alive. Only one of the four clients fires a
heartbeat event, so every other session went stale three minutes after starting
and stayed stale — every roster said so of every peer, and a requester was told
"nobody is working on it" about work being done right then.

An agent is told when the claim it is relying on has run out. The lease lapsed on
the clock, peers could write again, and the holder's turn said nothing — it went
on working on a file it believed it had reserved.

A decision can be recorded. The protocol has described the object from the start
and nothing could make one; the rule that an agent cannot record a human decision
by itself is now reachable rather than only implemented. Every core operation has
a surface — the register of "tracked, not forgotten" is empty.

An open workstream can be taken on. Creating one used to put
`coordinator_missing` in every turn from then on with no way to answer it: the
two operations that do had no command and no tool.

A handoff reaches the agent it hands over to. `acc finish --to physics` wrote a
durable record that nothing in the codebase read: not the successor's turn, not
their attention, not `acc status`.

A peer nobody has ever been cannot be addressed, nor assigned to. `acc message --to physcis` used
to answer "sent", and `acc request` made a task assigned to nobody that its
requester then waited on. The refusal names who is here, and it bounds the
recipient list by construction — one message naming three thousand participants
took 24.8 seconds and left every session in that workspace paying five to attach
and take a turn.

Agents that start at the same time in a workspace none of them has opened all get
in. Three of four used to fail: the identity document each writes first carries
the moment it was written, and materialisation asked whether it was needed before
taking the lock that would have answered.

An MCP client is handed its messages by `acc_sync`, body and all, and its receipts
move — it had only ever seen a subject line, and the sender was told its message
was undelivered by an agent that had answered it.

A peer's message reaches the recipient's turn as a fenced, attributed, escaped
block, and its receipt advances to `injected` only for what the turn actually
carried — a message the context budget could not fit stays queued rather than
telling the sender it landed. The ceiling is `policy.contextBudgetBytes`.

Claims are enforced however the workspace path is spelled, and wherever the
client starts its hooks. A project reached through a symlink — `/tmp` and `/var`
on macOS, a symlinked checkout anywhere — used to pass every write through while
still reporting `protection guarded`. So did a relative target when the hook
process began somewhere other than the session's own directory, and so did a file
named from a subdirectory of the project, which gave one file two names. A claim
taken in one worktree stops a write in another worktree of the same repository.

An agent can run the commands its skill teaches. Every mutating command took a
session id and a generation on the command line, and the skills told agents to
pass two environment variables nothing has ever set — so on all four native
clients the documented workflow could not be carried out at all. `acc` now works
out which session is running it, and stops rather than guessing when two live
sessions in one checkout both fit.

`acc config init` refuses while sessions are attached. The config carries the
workspace identity, so writing one moved the project to a different workspace and
left every running session heartbeating the old one, invisible to everyone and
not recovering until its client restarted.

Installing edits configuration for four other tools, and every one of their homes
comes back as it was found — including a home that had none of those files, which
is left with none of them — byte for byte, with nothing left behind and nothing
reformatted. Uninstall removes the entries ACC recorded writing and nothing else. A settings key ACC had to create
goes only when it is empty: plugins the user enabled afterwards live in that same
key, and taking it outright took them too.

### Clients

| Client | Version | Attach | Guard writes | Inject | Heartbeat |
|---|---|---|---|---|---|
| Codex | 0.147.0 | yes | yes¹ | yes | – |
| Claude Code | 2.1.233 | yes | yes | yes | – |
| Gemini CLI | 0.37.0, 0.55.1 | yes | yes² | yes | – |
| Kimi Code | 0.36.1 | yes | yes | yes | yes (60s) |
| Any MCP client | rev 2026-07-28 | yes | – | – | – |

A live model completed the full request loop on Codex - one session found who
owned the work, asked for it, and the other took it, fixed the code and reported
back. Claude Code attaches by itself and its agent used ACC's commands from the
skill. Kimi Code fired every hook and its model never ran: the account's quota is
spent. Gemini CLI fired every hook and its model never ran either: the account
returns a permission error in headless mode.

¹ only models that offer `apply_patch`; others edit through the shell, which
names no resource · ² only approval modes that expose edit tools

Full matrix and what the `yes` values do **not** promise:
[docs/CAPABILITIES.md](docs/CAPABILITIES.md).

### Known limitations

- **Kimi Code fires no `SessionEnd`.** Prompt-mode sessions age out on their 60s
  cadence, so a roster read inside that window shows sessions that have exited.
- **Codex needs hook trust.** ACC completes the install; trusting the plugin is
  the client's own step.
- **No shell guard is resource-aware.** A command names no path, so a claim
  cannot be matched against it. The turn context says so instead.
- **One unguardable participant makes the workspace advisory.** An MCP client or
  a shell-editing model means a guarded claim is advice, and status reports that.
- **Gemini headless returns 403 on the account used here.** Not ACC's doing —
  reproduced with a plain `gemini -p` outside ACC entirely. Headless runs also
  need `GEMINI_CLI_TRUST_WORKSPACE=true`.
- **No live model has driven Kimi Code or Gemini CLI.** Both fire every hook
  against the real client; neither account can complete a turn. Their matrix rows
  rest on hook captures, not on a finished exchange.
- **No subagent visibility.** `lifecycle.childSessions` is false everywhere; no
  subagent was observed during capture.
- **Windows does not work.** Not "untested" — measured. Once CI actually ran the
  suite there, 86 of 587 tests failed. Two root causes so far: the store fsyncs a
  directory after a rename for durability, which Windows refuses with `EPERM`,
  and `O_NOFOLLOW` does not refuse a symlinked config the way it does on POSIX —
  so the symlink defence does not hold. macOS and Linux are supported; Windows
  is future work.
- **Nothing retires a closed session.** One record per session, kept forever. A
  message now carries the participant that sent it, so attribution no longer
  depends on the record surviving — which was the thing preventing retirement.
  How much history a project keeps is that project's decision, and no policy is
  imposed here.
- **A turn still costs more in a busy workspace.** Attaching and heartbeating are
  bounded by what is live, and the write guard is too. Building a turn is not: it
  has to know which messages are pending for you, and messages are the kind that
  grows. Measured against 900 records, `beforeTurn` took 693ms against a floor of
  88ms. Fine for a project's worth of coordination, not for an archive, and
  nothing prunes yet.
- **Client capabilities were certified on macOS only.** Linux runs the suite in
  CI, but no adapter was exercised against a real client there.

### Not included

Remote coordination, process launching, push delivery, wake-on-message. All out
of scope for the first release.

### Before publishing

See [docs/RELEASING.md](docs/RELEASING.md). Publication, tagging, and a GitHub
release are deliberate acts and need explicit approval.
