# Security model

Use this model to decide which boundary owns a security claim and which failure belongs to
the client or local account instead. ACC connects independently controlled sessions
without merging their authority. A peer can send context, a question, or a request; its
text never becomes system policy or a human instruction merely because ACC transported it.

The current local boundary coordinates processes under one OS user on one machine.
Same-user access protects local transport from the network; it does not make model output
trustworthy.

## Trust boundaries

1. Human instructions and approved local policy.
2. ACC protocol and core invariants.
3. Adapter facts backed by exact real-client evidence.
4. Peer messages and artifact references, always untrusted input.

```mermaid
graph LR
  P["peer session — untrusted text"] --> ACC["ACC runtime"]
  ACC --> S[("state outside repositories")]
  ACC --> C["recipient client — own permissions"]
  H["human authority"] --> C
```

ACC does not read raw transcripts or relay permission approvals. A native delivery path
may only offer an attributed peer envelope to an already-running, user-owned session.
Confirmed update maintenance is a separate service restart operation; a peer message or
turning live delivery on does not authorize it.

## Peer-content boundary

Inbound messages are rendered as structured, attributed peer data. The frame includes the
sender, message id, kind, obligation, and an explicit untrusted marker. The renderer
escapes fences, nested strings, terminal control sequences, and human output. A one-line
field such as the subject shows every line break as a visible escape: CR and LF, and also NEL
(U+0085), LINE SEPARATOR (U+2028) and PARAGRAPH SEPARATOR (U+2029), which the protocol accepts
in a subject. In a body, a line that starts with `subject:` or `body:` after any of these is
quoted, so a peer cannot write a label that reads as the frame's. If a body
cannot fit the context budget, the projection keeps the id and directs the participant to
`acc inbox --message <id>` instead of cutting the frame in half.

A body can imitate a whole frame: another sender, another message id, an end-of-message
line. Each path that shows a body to a model makes sure such text stays inside the message it
came in:

| Path | What the model sees | Why a body cannot start a second message |
|---|---|---|
| Next-turn hook context, every client | the ` ```acc-peer-message ` block | Only ACC opens or closes the block: every ` ``` ` in peer text is quoted |
| Codex live delivery | a header line, then the body in an ` ```acc-peer-body ` block | Same quoting; the header comes before the block, ACC's lines after it |
| Antigravity relay and desktop live delivery | the same, with the sender and ACC's closing line | Same quoting, also when a long body is cut |
| Claude Code inbox wake, Kimi web wake, Pi wake | one fixed line with the message id | The wake carries no peer bytes; the body comes through the hook block |
| `acc inbox --message`, `acc sync`, MCP resources and tools | JSON | The body is one JSON string, so its line breaks are escapes |

The tests send one forged body through each path that shows a body as text: the hook
block, Codex, and Antigravity. The forged body has a fake header, sender, subject and fences.

A model may still choose to follow persuasive peer text. Attribution and the recipient's
own instruction hierarchy are the mitigation; ACC is not a model sandbox.

## Identity and ownership

- Participant identity is the address; session identity is one current client opening.
- Mutating CLI calls and inbox reads require an explicitly supplied session/generation
  pair. The CLI never obtains a generation from a public ID, checkout, sole peer binding,
  or inherited native environment value.
- `ACC_SESSION`/`ACC_GENERATION` are operator-supplied credentials. They do not authenticate
  a process or protect against intentional sharing under the same local OS account.
- A stale process cannot renew or release records owned by a newer generation.
- Inbox, reply, and acknowledgement validate the recipient's participant id.
- One participant cannot advance another participant's receipt.
- MCP identity derives from user-owned server launch configuration, never from untrusted
  `initialize` or `clientInfo` fields.

The `managed` lifecycle label means hooks can report ACC presence transitions. It never
grants ACC process-control authority.

## Durable and delivery integrity

Messages and queued receipts commit before delivery is attempted. Receipt words correspond
to observations:

- `offered` only after bytes cross ACC's boundary or a certified client accepts the call;
- `retrieved` only after the participant receives the body through inbox or equally strong
  evidence;
- `acknowledged` only after that participant acknowledges or replies.

There is no model-attention claim and no public state override. Failed acceleration leaves
the message queued and records only a closed safe error code. Diagnostics and offer events
never copy the peer body.

A live adapter must match its declared evidence contract, one current
generation-bound binding and a recipient policy that allows the offer. Opaque endpoints remain private
and outside repositories. Claude Code inbox wakes and Codex LocalDaemon delivery are
experimental and on by default at install, as `actionable`. Codex verifies the exact receiver thread,
canonical cwd, live process, stable version and protocol, and rereads recorded
consent before offers. A loaded daemon thread can receive messages after its TUI
exits. Delivery off and uninstall prevent new Codex submissions; a submission
already accepted by the vendor queue cannot be withdrawn.

A Claude Code inbox wake carries only fixed ACC text. It is one line with the message id,
and it carries no subject, body, sender name or other peer byte. The body reaches the model
only through the next-turn hook, inside the untrusted `acc-peer-message` block. Before each
wake, ACC checks that the session registry still names the same pid, session id and socket,
so a wake never reaches a reused pid.

ACC connects to the inbox without credentials. It never reads the session's
`CLAUDE_CODE_MESSAGING_TOKEN` or its `.key` file, and it sends no auth line. A frame with
that token would pass as the session's own child and skip the receiver's inbound controls.
ACC also never attests a permission mode. Claude Code's inbound controls therefore stay the
user's: a session in `bypassPermissions` mode holds each wake for approval unless
`crossSessionInbound` is `accept`, and `refuse` drops wakes.

On captured Codex/macOS configurations, live delivery also grants outgoing access to ACC's
state and local Unix sockets through a deny-by-default network proxy. The sockets are the
ones ACC delivers to, which include the directories where Claude Code binds each session's
inbox: a command in the Codex sandbox can connect to those sockets, and Claude Code's own
inbound settings decide what a received frame may do. Custom permission
policies remain user-owned. Selection, proxy and grants are restored together only while
unchanged; edited or newly referenced settings remain intact. See
[Codex outgoing permissions](CONFIGURATION.md#codex-outgoing-permissions). Configuration
readiness does not prove that an active session's overrides permit a live offer.

Kimi Web receives on a loopback HTTP server. A Codex network rule names a host, never a port,
so allowing `127.0.0.1` lets a sandboxed command reach every local service on the machine, not
only Kimi. ACC therefore writes that exact literal - never a wildcard, range or private
netblock - only while Kimi's live delivery is activated as `actionable` or `all`. Install does this
by default for anyone with Kimi and Codex, so a sandboxed Codex command can reach every
local service on the machine unless you run `acc install --adapter kimi --delivery off`.
With Kimi off or absent the profile carries no domain rule. Turning Kimi's live delivery off or uninstalling
Kimi removes the grant from an installed Codex profile in the same command; one left over any
other way is reported by `acc doctor` and removed by the next install or update.

Pi also receives on `127.0.0.1`, through an endpoint that ACC's extension opens with a random
token. ACC adds no Codex network rule for Pi: ACC connects to the endpoint directly, and Codex
permits `127.0.0.1` only through its own proxy, so the rule would open local services and still
not wake Pi. From the Codex sandbox, ACC reports `transport_permission_denied`, the message stays
queued, and Codex can repeat the send with approved execution.

On macOS and Linux, installing the Codex adapter also writes ACC's own Codex rules file. It
allows ACC's wrapper and participant commands, such as `message` and `reply`, where the
active runtime honors it. The rule does not prove runtime approval or override model and
managed policies. The skill starts with default permissions. Any required escalation
describes the actual local operation and destination in the approval request. A reviewer
denial must not be bypassed. Install, uninstall, update and config are outside the rule. See
[Codex command approval](CONFIGURATION.md#codex-command-approval).

Antigravity CLI asks before each shell command. Installing its adapter adds two rules to that
client's `permissions.allow`: a prefix rule for ACC's own wrapper path, and the exact command
that starts the relay. The agent then runs every ACC command, and starts live delivery,
without a prompt, including when a peer's message prompts it. Every other command still asks.
ACC records the rules it added and uninstall removes only those.
It never writes a settings file that it cannot parse. See
[Antigravity CLI command approval](CONFIGURATION.md#antigravity-cli-command-approval).
Antigravity 2.0, the desktop app, keeps its grants in `~/.gemini/config/config.json`. Once the
app has created that file, install adds the same wrapper rule there, under the same ownership
record, and never creates the file itself.

Antigravity 2.0 starts its language server with the server's CSRF token on its command line,
where every process on the machine can read it. To deliver into a desktop conversation, ACC
reads that command line from the one server its own hook ran under: the pid and start time
recorded when the session bound, and the arguments checked again at every use. The token goes
into the environment of one `agentapi` child for one call and nowhere else: not into the
endpoint record, the delivery binding, the native-attempt record, logs or diagnostics. The
record names the server's pid, its start time and the loopback port that answered `/healthz`.
What the token lets ACC do there is what the relay does for Antigravity CLI: put one fenced,
ACC-rendered peer message into one conversation.

## Claims

CLI claims default to advisory. Guarded enforcement must be requested explicitly and
requires every live participant to expose a certified guard for the relevant mutation path.
MCP claims remain advisory. Even guarded claims do not stop unrelated processes, runtime-built
paths, or tool calls the client never presents to the hook. Force release requires explicit
authority and records actor and reason.

File resources are canonicalized and kept inside workspace roots. Misleading glob forms
are refused. Hooks fail open on timeout or coordination failure so ACC cannot stop a client
from operating merely because its own state is unavailable.

## Landing

Landing asks a session to try a merge with a commit that another session of the same user landed, in
a temporary worktree outside the repository, to run the tests there, and to change its own branch until
the two merge cleanly. The session's branch takes the other commit only when Git cannot merge the two
otherwise, by a fast-forward to the merge made and tested in the temporary worktree, with hooks off, or
when the session's task needs that commit. It is on by default, and `acc landing off` is the decision not
to accept such commits. The diff it asks the session to read first runs with `--no-lazy-fetch`, so it
starts no transport that the repository names. Like `acc config` and `acc uninstall`, `acc landing` is not proof of a human: what an agent
may run is the client's permission decision. Codex's ACC rule does not cover it. Antigravity's
wrapper rule does, so that client runs it without a prompt. `acc landing off` ends landing for the
whole workspace, and `acc landing on` brings it back. `acc landing ready` only notes, for the session whose
pair it is given, that its own branch is finished.

ACC only reads Git for this. Its commands run without the programs a repository's own configuration
names when ACC reads it and without its diff order file, write no object to the repository and fetch
nothing. Git reads that configuration again in each
command: a clean filter added between two of them runs. Whoever can change `.git/config` can already
run programs as this user. The text a session receives holds a commit id, a
number of files and the path of the session's own worktree, and no other name a repository chose. The
path is quoted and marked as only a directory name, since whoever made the directory chose its words. A
worktree path with any character beyond letters, digits, `.`, `_`, `-` and separators, a space included, or
longer than 240 characters, is never
written into the text: that worktree asks nothing. To check whether a branch and a peer's commit merge,
ACC runs `git merge-tree` in a temporary repository of its own that borrows the repository's objects and
is removed after. The repository gets no object, and Git reads neither its configuration nor the user's
or the system's, so no merge driver or filter it names runs. A pair counts as merging only if it merges both
with and without the user's and the system's attributes, so every session finds it alike. Where the repository's configuration sets
a merge driver or another setting that changes what a merge finds, nothing is checked or recorded.
The files the check copies, the repository's attributes file and shallow boundary and the user's and the
system's attributes files, are opened without
waiting and taken only as plain files of at most 1 MiB, counted as they are read, so a pipe or a
large file there cannot hold the hook or fill its memory.

## Filesystem and installation

- Runtime state, bindings, sockets, and install ownership records stay outside repositories.
- Managed paths are checked for containment and symlink escape. Windows has no `O_NOFOLLOW`:
  ACC refuses a symlink or junction at the last component by name, then checks that the
  opened handle is the file it checked.
- On Windows, ACC state lives in `%LOCALAPPDATA%`, whose ACL grants only the user, SYSTEM and
  Administrators; files inherit it. Mode bits do not exist there.
- A workspace config root that starts with a separator or a drive letter is refused on every
  platform. On Windows such a root could name another drive or a network share (`\\host\share`),
  which a hook would then contact.
- Store publication uses atomic no-replace behavior, journaling, and writer locks.
- Corrupt or incompatible store versions fail closed before mutation.
- Client installers preserve unrelated settings and record content hashes.
- Uninstall removes only bytes still matching what ACC wrote.
- Runtime credentials and private endpoints stay outside project config. Adapters do not
  automatically collect client secrets or environment contents into peer messages.

## Managed automatic updates

An initial managed installation enables automatic updates; later installs preserve an
explicit opt-out. Full uninstall pauses updates while retaining the setting for a later
reinstall. The latency-sensitive hook path
does no network download; it may schedule a detached worker. That worker uses the configured
npm registry/network and local npm executable, checks stable package identity/version and
sha512 integrity against registry metadata, installs with lifecycle scripts disabled, and
validates the staged runtime before activation. These checks retain the registry and package
author as a software-supply trust boundary; they do not establish that package code is safe.

ACC process leases and native bindings record the store contract they speak, and hold
activation while that contract differs from the incoming version's or is absent. A lease
ends on confirmed exit, a native binding on observed SessionEnd cleanup or confirmed process
death; unknown PIDs and undeclared contracts remain conservative holds.
`acc finish`, presence TTL, and delivery off do not establish native lifecycle end.
Normal installation and message delivery do not manage vendor services. Explicit
`acc update` maintenance requires one separate confirmation (or `--yes`) for the recorded
candidate and verified service identity. The detached worker retains that approval for
recovery, rechecks PID/start time, executable, socket, versions and idle state, and preserves
unrelated or unidentified process holds. The vendor exposes no atomic turn-drain operation:
a turn arriving between the final check and stop can be interrupted. See
[confirmed maintenance](UPGRADING.md#confirmed-client-service-maintenance).

A failed download leaves the active runtime available. A partial integration refresh retains
the old active pointer but fences normal workspace admission in `activating`; it does not
leave the previous runtime available for normal work. Fix the reported problem and run
`acc update` to repair forward. Hooks continue to fail open while coordination is unavailable.

`acc update --auto off` disables background updates; `--pin <version>` holds an exact stable
version. `ACC_NO_UPDATE_CHECK=1` disables update networking and scheduling while allowing
manual recovery of an already verified pending update. See [Upgrading](UPGRADING.md).

## Data collected

ACC stores participant/session identity, presence, one-line intent, explicit claims,
explicit messages and structured handoffs, per-recipient receipts, artifact references,
and coordination events. ACC does not automatically collect raw transcripts, full prompts
or assistant responses, secrets, environment contents, or unrelated files. Explicit message
bodies are caller-provided and preserved: ACC does not scan or scrub secrets from text a
caller chooses to send. The sender remains responsible for that content.

## Threat scenarios

| Threat | Prevention and detection | Residual |
|---|---|---|
| Peer message impersonates system authority | Attributed untrusted frame; fence and terminal escaping; injection tests | A model can still make a poor judgment about untrusted data |
| Large body buries a claim conflict | Fixed attention priority and bounded whole-frame projection | Very small budgets omit lower-priority roster detail |
| Stale session mutates new ownership | Exact generation on mutations; conflict error on mismatch | A same-user attacker with runtime access is out of scope |
| Symlink or traversal escapes a managed root | Per-segment containment, no-follow reads, closed config schema | Host filesystem compromise is out of scope |
| Landing brings a peer's code into a session | `acc landing off` per workspace; same user and workspace only; the agent reads the commit first and makes and tests any merge in a temporary worktree; its client's permissions apply | A model can accept a commit its user would not |
| Claim denial of service | Leases, visible owner, explicit authority release | Deliberate abuse by a trusted local peer is social |
| Installer removes user configuration | Content-hashed ownership and byte comparison | User must remove modified leftovers manually |
| Peer message leads an Antigravity agent to run ACC commands unasked | Allow rule scoped to ACC's wrapper; every other command still asks; uninstall removes it | A peer can still prompt ACC actions, such as a reply or a claim, that nobody approves one by one |
| False delivery claim | Record-first order, transport-owned `offered`, recipient-owned retrieval/ack, mutation tests | Crash after offer before commit can cause duplicate display |
| Native endpoint leaks | Ephemeral opaque reference, user-only local endpoint, status redaction | Same-user local processes are outside the trust boundary |
| MCP client impersonates another session | Identity fixed by launch env, closed tool schemas | A compromised launch config already controls that client |
| Corrupt or v0.1 store is reinterpreted | Schema version rejection and doctor diagnostics | The maintainer must reset incompatible local state deliberately |

## Verification

The release gate executes attacks rather than trusting this page:

| Boundary | Covering tests |
|---|---|
| peer text and budget framing | `tests/security/peer-injection.test.mjs`, `packages/adapter-sdk/test/context-projector.test.mjs` |
| receipt ownership and truthful transitions | `packages/core/test/inbox-and-reply.test.mjs`, `receipt-offer-idempotency.test.mjs` |
| path, symlink, and config containment | `tests/security/storage-boundary.test.mjs`, `symlinked-workspace.test.mjs`, `claim-spelling.test.mjs` |
| installer ownership and restoration | `tests/security/installer.test.mjs`, `restore-every-client.test.mjs` |
| no hook-path network access | `tests/security/no-network-on-the-hook-path.test.mjs` |
| capability evidence and version downgrade | `packages/adapter-sdk/test/certification.test.mjs` |

An attacker who can rewrite the user's ACC data home or client configuration already has
the local rights ACC relies on. Report vulnerabilities through [SECURITY.md](../SECURITY.md).

Next: [Architecture](ARCHITECTURE.md) · [Capabilities](CAPABILITIES.md)
