# Pi compatibility

## Captured environment

- Pi 1.8.0, macOS arm64, captured 2026-12-16
- Interactive sessions with a real model, GPT-6.2 Sol through a ChatGPT plan
- An ACC package installed into an isolated home; its SHA-256 is in the capture

The turn, guard and session payloads were captured separately:

- Pi 1.8.0, macOS arm64, captured 2026-12-16
- RPC mode with a local model stand-in, an isolated home and a recorder in place of `acc-hook`
- The fixtures keep the events that the extension sent, with neutral paths, identifiers and credentials

## Delivery behavior

The Pi extension binds a wake endpoint to `127.0.0.1`. Each launch publishes a distinct private record under the Pi profile, so an old record cannot block a resumed session. Discovery ignores dead process IDs before probing candidates. The launch record also names the version of the running Pi, so ACC does not start `pi --version` for a session. POSIX requires owner-only directory and file permissions; Windows requires a private access list and verifies it before writing the bearer token. An existing directory that cannot be verified is not modified. The ACC runtime binding refers to that record without storing a second copy of the token. Health and wake use direct loopback HTTP connections rather than a configured proxy.

The extension binds a durable ACC inbox address to the canonical Pi session file on first launch. A saved session can enroll on its first Resume, and a session already open during installation can enroll on Reload. ACC publishes the complete private identity record atomically. Later launches must present the same session file, and new and forked sessions need their own identity. The first session file to enroll holds its Pi session ID in every workspace, so a copy with the same ID never gets the address. The enrollment itself belongs to one workspace, as the inbox does: opening the session file in another workspace enrolls it there separately. An inbox that already exists in a workspace without an identity has no proven owner, so Pi uses a separate inbox there, as it does when the identity record is invalid. A lost native binding or another participant at the same address does not lock an enrolled session out, and ACC rebuilds the binding to the session the store last recorded for a verified launch. A launch credential is valid only in the workspace that issued it. Identities written by development builds of this adapter before 2026-12-15 had no workspace and are not read. Recover the original identity from a trusted backup when available. For an incomplete identity created before any inbox existed, stop the affected Pi launches, set the incomplete record aside, and reopen the original file.

The active process registration is revoked when Pi switches sessions, so a different live Pi process can resume the original session without waiting for the old process to exit. The MCP child verifies its launch credential against the registration in ACC's data home. After takeover, tools that act on that session verify the current launch in the store. A superseded launch stays retired even after its successor finishes. A missing or unsafe wake record disables live delivery and leaves the verified durable inbox available.

The capture passed seven cases, and the same cases passed on Pi 1.10.0:

| Case | Observed |
|---|---|
| Idle session | Woke with no user input. ACC's context showed the question, and the model answered. |
| Message during a run | Pi finished the run, then took the wake. The model read the body with `acc_inbox` and answered. |
| Reply | Recorded in the same thread; the question became `acknowledged`. |
| Repeated send with the same key | One message id, shown to the model once. The send reports a wake both times. |
| Closed session | The question stayed queued. |
| Two open sessions | Only the addressed session woke. |
| Resume | The session kept its address, answered the queued question and woke again. |

`fixtures/delivery/pi-1.8.0.json` is the capture and
`fixtures/delivery/pi-1.8.0-product-evidence.json` holds its cases, without prompts, answers or
transcripts.

Pi 1.10.0 and Claude Code 2.1.349 also asked and answered each other. Each question woke an idle
session, and neither user typed in the session that answered.

Pi 1.10.0 and Codex 0.178.0 asked and answered each other too. Codex took Pi's question in its
shared local service. The Codex sandbox refuses ACC's connection to Pi, with the default
permissions and with ACC's permission profile. ACC then reports `transport_permission_denied`, and
the message stays queued. The Codex model asked the user to approve the same send with the same
key, and Pi woke and answered. A Codex reply to Pi needs the same approval to wake it.

Earlier checks on Windows x64 used a development build. On 2026-12-06 two Pi 1.8.0 sessions woke
each other, and Pi 1.8.0 and Codex 0.174.0 exchanged a request and a reply. The packed candidate
was not captured there.

## Turn, guard and session hooks

The extension runs ACC's hook for four Pi events. It sends the session, the launch proof, and only the path or the command of a tool call. It never sends a prompt, file contents or a tool result.

| Pi event | What ACC does |
|---|---|
| `session_start` | Registers the session, so peers see it before the first prompt. Pi does not wait. |
| `before_agent_start` | Adds pending peer messages and attention to the model context as a hidden message. |
| `tool_call` | Refuses `write`, `edit` and `bash` calls that would change a file that another session holds with a guarded claim. |
| `session_shutdown` | Records the end with Pi's reason. A reload is not an end. |

In the capture, the model received the context in its first request. The blocked `write`, `edit` and `bash` calls changed nothing, and the model received the reason. Interactive sessions with a real model repeated this on 1.8.0 and 1.10.0 for a note at the next turn, a refused `edit` and a refused `bash` write. A real model often checks the claim first and does not try the write.

For `write` and `edit`, the guard resolves a path the way Pi's tools do: a leading `@`, `~`, `file:` URLs, Unicode spaces, and on Windows the drive forms of POSIX shells.

Peers can see the name of a launch in ACC's records. The name commits to a credential that only the launch has, so it cannot be used to end or act for the session.

A hook that does not start, fails or takes too long never stops Pi. The extension waits ten seconds at most, and the hook gives up by itself after five. At exit Pi waits only until the hook has received the event, half a second at most.

## Limits

- `before_agent_start` fires when a run starts. A message that arrives during a run waits for the next run, or for the wake that Pi queues.
- The guard covers Pi's own `write`, `edit` and `bash` tools. It does not cover the optional Windows `powershell` tool, a tool that another extension adds, or the user's own `!` commands.
- For `bash`, the guard follows the same rules as for other clients. It covers writes that the command text shows. It does not expand `~`, variables or the drive forms of POSIX shells.
- A Pi process that is killed sends no end. ACC then sees that the process is gone and shows the session as offline.

- Native delivery is experimental and applies only to Pi sessions that load the ACC extension.
- Offline sessions keep messages in the durable ACC inbox.
- The first enrollment of a session ID is trusted as it comes. A local process of the same user that knows the ID of a session ACC has never seen can enroll another file with it first. The original session then gets a separate inbox without live delivery, and no existing inbox becomes readable. Same-user local processes are outside ACC's trust boundary, and a session started with the extension enrolls at once.
- `delivery.replyRoute` is false; replies are ordinary ACC messages.
- This capture does not establish delivery latency, remote-machine transport, a packed run on Windows or Linux, or support for Pi versions below 1.8.0.
