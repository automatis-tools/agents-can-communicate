# MCP

Use `acc-mcp` when a client can call MCP tools but has no native ACC adapter. The server
exposes durable messages, threads, receipts, intent, claims, and handoffs over stdio.
Receiving through MCP requires manual polling: it cannot infer the client's lifecycle,
intercept writes, inject a normal turn, or wake the MCP client for incoming messages.
Outgoing messages commit first and may then be offered through an eligible recipient's
native adapter when that recipient's delivery policy permits it.

```mermaid
graph LR
  C["independently opened MCP client"] -->|"stdio JSON-RPC"| M["acc-mcp"]
  M --> S[("ACC durable store")]
```

## Configure the server

```json
{
  "command": "acc-mcp",
  "env": {
    "ACC_MCP_PARTICIPANT": "research",
    "ACC_MCP_WORKSPACE": "/absolute/path/to/project"
  }
}
```

`acc-mcp` accepts no command-line arguments. `ACC_MCP_PARTICIPANT` is the stable recipient
identity for this server. It comes from user-owned launch configuration, never from MCP
`initialize` or `clientInfo`. `ACC_MCP_WORKSPACE` should be absolute; without it, the
server uses its launch directory, which may be a different workspace from the other
sessions.

A directory that cannot be a workspace still gets a server that answers `initialize`,
`tools/list` and `resources/list`. The home directory that holds ACC's own state is one such
directory, and so is a directory whose state ACC may not read. A client or an MCP directory can
catalogue the tools there. Each tool call and each `resources/read` then fails with
`no workspace:` and the reason. Set `ACC_MCP_WORKSPACE` to the project to use them.

The server supports initialized MCP clients using `2025-06-18` or `2025-11-25`, and
the per-request metadata interface in `2026-07-28`, over newline-delimited JSON-RPC stdio.
Initialized clients send `initialize`, accept the negotiated revision, then send
`notifications/initialized` before calling tools. Unknown initialization revisions receive
`2025-11-25`; the client decides whether it supports that revision. Transport initialization
does not create an ACC participant: a tool call or inbox resource read resolves it.

Tool input schemas are closed: unknown fields and invalid conditional shapes are
rejected before a session is resolved. Approve the ACC tools through your client's normal
permission controls. A headless client configured to reject approval requests can connect
successfully yet refuse tool calls; that is distinct from a protocol handshake failure.

## Call the durable tools

| Tool | Required input | Optional input |
|---|---|---|
| `acc_status` | — | — |
| `acc_sync` | — | `cursor`, `scope: delta|full|history`, `limit: 1..500`, `kind`, `messageId`, `current` |
| `acc_work` | `summary` and `mode`, or `clear: true` | `state`, `resourceHints` |
| `acc_claim` | `action`; exactly one of `resource` or `resources` for acquire, `claimId` for renew | `mode`, `enforcement`, `reason`, `leaseSeconds` where valid |
| `acc_release` | exactly one of `claimId`, `claimIds`, `resource`, `resources`, or `all: true` | — |
| `acc_message` | `to`, `subject`, `body` | `kind`, `obligation`, `clientMessageId`, `supersedes`, `withdraws` |
| `acc_request` | `toParticipantId`, `title` | `detail`, `clientMessageId` |
| `acc_inbox` | — | `messageId`, `cursor`, `limit: 1..500` |
| `acc_reply` | `messageId`, `body` | `subject`, `clientMessageId` |
| `acc_ack` | `messageId` | — |
| `acc_finish` | `goal` | `status`, `completed`, `remaining`, `blockers`, `toParticipantId`, `clientMessageId` |

All tool names above are the complete model-facing surface. There are no execution or
client-control tools.

Send-like tools return a raw structured object with `{ message, delivery }`; their text
content is the JSON serialization of the same value. Default `acc_inbox` returns
`{items, nextCursor}`: read-only pending message summaries paired with receipts, newest
first. It never retrieves bodies. Pages default to 20 items, at most 12,000 bytes of
formatted page JSON before MCP framing. `cursor` is the complete message id from
`nextCursor`; omit it on a new poll to see arrivals. Reading or acknowledging the anchor
between pages does not shift continuation. The summary field allowlist, byte limit,
and live-page semantics are described in [CLI](CLI.md#inbox-reply-and-acknowledgement).

With an exact `messageId`, `acc_inbox` returns a one-item array with the complete
message/receipt pair and advances only that participant's receipt to `retrieved` when
needed. Exact acknowledged inspection preserves receipt state, timestamp, and event
history. Do not combine `messageId` with cursor or limit. Resolved mail stays out of lists.
`acc_reply` writes an `answer` and acknowledges the original atomically. It additionally
returns `receipt` for that original message; `message` and `delivery` describe the outgoing
answer. `acc_ack` exposes no receipt-state parameter. It refuses an unanswered question
or request without changing the receipt; use `acc_reply` to answer, clarify, or decline.
An already acknowledged receipt remains unchanged. `acc_reply` may follow an acknowledgement
or an earlier answer; distinct replies need distinct retry keys. Acknowledgement does not
establish acceptance of work, and an acceptance reply does not establish completion.

For initialized 2025 clients, array results such as exact `acc_inbox` reads are JSON in text content,
with `structuredContent` omitted because those revisions require an object there.
Object results retain both representations. The 2026 interface also returns raw arrays
in `structuredContent` and uses the `resultType: "complete"` envelope.

Resources are `acc://snapshot`, `acc://roster`, and `acc://inbox`. Reading `acc://inbox`
resolves the configured MCP participant and returns the same read-only summary page as
`acc_inbox {}`. Continue via the tool using `cursor`; retrieve a body with `messageId`.
Snapshot and roster reads do not advance receipts either. `acc://snapshot` and sync with
`scope: "full"` remain unbounded, for explicit workspace forensics.

`acc_sync {scope: "history", kind: "handoff"}` returns
`{scope: "history", view: "summary", items, nextCursor}` using the same message summary
fields and page limits. The optional kind filter applies before paging. Continue with
the complete `nextCursor` message id and the same filter. Then use
`acc_sync {scope: "history", messageId: "message_x"}` to receive one complete historical
message in `items`, with `view: "message"` and no receipt change. Exact reads reject
cursor, limit, and kind. `kind` and `messageId` require history scope; delta/full retain
16-digit event cursors. History exposes recorded peer claims, not their current validity.

An addressed handoff requires a participant already known to the workspace. For a future
session that has not joined, omit `toParticipantId` to leave a workspace handoff. A later
session can recover that historical handoff through the history list and exact read;
its addressed inbox will not contain past workspace broadcasts.

## Acquire and release claims

Acquire one resource with `acc_claim {action: "acquire", resource: "file:src/a.mjs"}`.
Use a nonempty `resources` array for an atomic batch:

```json
{
  "action": "acquire",
  "resources": ["file:src/a.mjs", "file:src/b.mjs"],
  "mode": "exclusive",
  "reason": "updating both modules",
  "leaseSeconds": 1800
}
```

Shared mode, enforcement, reason, and lease apply to every resource. `enforcement` is
`advisory` by default. With `guarded`, a peer whose client has a write guard refuses to change
the claimed files. Duplicate resources after
normalization are rejected. A conflict changes no claims, including existing leases.
Batch error `details.conflicts` identifies each blocked requested resource and its holders.
Repeating acquisition renews this session's existing claims on those resources.
`action: "renew"` still accepts only one `claimId` and its optional lease.
Renewing a lapsed claim is refused with a conflict; acquire the resource again, which
reuses the lapsed record when the resource is still free.

Release uses one mutually exclusive selector: `claimId`, a nonempty `claimIds` array,
`resource`, a nonempty `resources` array, or `all: true`. For example,
`acc_release {resources: ["file:src/a.mjs", "file:src/b.mjs"]}` releases both claims atomically.
Duplicate selectors after normalization are rejected. Explicit targets must exist and
belong to this session. A missing or foreign target fails without removing any claims.
MCP offers no force-release authority.

`acc_release {all: true}` releases only this session's current claims in its workspace.
An empty set succeeds, including for a solo ephemeral session. Release keeps the session
and intent open. `acc_work {clear: true}` clears intent, `acc_ack` acknowledges a message,
and `acc_finish` records a handoff and closes presence.

Scalar acquisition returns the existing Claim. Scalar release returns `{released: claimId}`.
Array acquisition returns `{claims: [...]}`. Array release and `all: true` return
`{released: [...]}`. Array inputs keep these shapes even with one element.
`all: true` can return `{released: []}`.
Repeating an explicit release after its targets were removed remains an error.
Each `all: true` call selects the current owned set, so a retry can release newly acquired claims.

## Account for the manual boundary

The generic MCP capability declaration is all false:

| Group | Effective behavior |
|---|---|
| lifecycle | no automatic session-start, resume, or end signal |
| context | no startup, before-turn, or safe-point injection |
| guards | no before-read, before-write, or before-shell interception |
| delivery | no `nextTurn`, `livePush`, or native `replyRoute` |

An MCP participant therefore reports `advisory` enforcement and `manual` lifecycle.
`manual` describes ACC presence reporting, not ownership of the external client. Because
workspace protection is the weakest live participant's real guarantee, one MCP session
makes guarded claims advisory for the room.

## Decision changes

`acc_message` with `kind: "decision"` accepts either `supersedes: ["message_x"]`
or `withdraws: ["message_x"]`: 1..16 unique existing decision IDs. Supply `to: []`
to inherit target authors and recipients, including offline participants, or add
recipients explicitly. Body states the new position or reason for withdrawal.
Any owned peer may record a change; competing branches are visible, not resolved by time.

`acc_sync {scope: "history", kind: "decision", current: true}` lists terminal
positions and withdrawals with bounded `decisionStatus` metadata. Exact history
reads include the same status and preserve receipts. `current` cannot accompany
an exact ID or other scopes/kinds. Replaced decisions leave ordinary inbox/attention;
they remain available by exact ID without an automatic acknowledgement.
See [decision lifecycle](PROTOCOL.md#decision-lifecycle).

## Poll without overstating delivery

`acc_message`, `acc_request`, `acc_reply`, and `acc_finish` record their outgoing message
before attempting delivery. The installed server uses the delivery router and recipient
policy to offer addressed messages through eligible native adapters whose policy allows it. If no
eligible route accepts a pending message, it remains queued for durable retrieval.
Inspect the returned `delivery` outcomes; sending through MCP does not guarantee a native
offer, model attention, or a reply. These outgoing routes add no receiving capability to MCP.

Poll `acc_inbox`, `acc_status`, or `acc_sync` to observe changes. Never repeat a mutation
merely to poll. For an intentional send retry, reuse the same `clientMessageId` and payload.
Supply the key on the first call if you need it available after a lost response; an omitted
key is generated and returned in `message`.

An MCP recipient retrieves a body with `acc_inbox` and its exact `messageId`. That read
advances the receipt to `retrieved` when needed, without proving model attention. A reply
or explicit ack records `acknowledged`; that state alone proves neither a separate retrieval
nor a native reply. Inspect the answer message separately when a response is required.

Use MCP when a client can call tools but exposes no measured hook boundary, and allow for
the polling latency of incoming messages.

Next: [Protocol](PROTOCOL.md) · [Capabilities](CAPABILITIES.md) ·
[Security model](SECURITY_MODEL.md)
