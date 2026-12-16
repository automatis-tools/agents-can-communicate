# Pi compatibility

## Captured environment

- Pi 1.8.0, Windows x64, captured 2026-12-06
- Two independently running interactive sessions in the same ACC workspace
- ACC 0.16.0 local experimental integration

## Delivery behavior

The Pi extension binds a wake endpoint to `127.0.0.1`. Each launch publishes a distinct private record under the Pi profile, so an old record cannot block a resumed session. Discovery ignores dead process IDs before probing candidates. POSIX requires owner-only directory and file permissions; Windows requires a private access list and verifies it before writing the bearer token. An existing directory that cannot be verified is not modified. The ACC runtime binding refers to that record without storing a second copy of the token. Health and wake use direct loopback HTTP connections rather than a configured proxy.

The extension binds a durable ACC inbox address to the canonical Pi session file on first launch. A saved session can enroll on its first Resume, and a session already open during installation can enroll on Reload. ACC publishes the complete private identity record atomically. Later launches must present the same session file, and new and forked sessions need their own identity. The first session file to enroll holds its Pi session ID in every workspace, so a copy with the same ID never gets the address. The enrollment itself belongs to one workspace, as the inbox does: opening the session file in another workspace enrolls it there separately. An inbox that already exists in a workspace without an identity has no proven owner, so Pi uses a separate inbox there, as it does when the identity record is invalid. A lost native binding or another participant at the same address does not lock an enrolled session out, and ACC rebuilds the binding to the session the store last recorded for a verified launch. A launch credential is valid only in the workspace that issued it. Identities written by development builds of this adapter before 2026-12-15 had no workspace and are not read. Recover the original identity from a trusted backup when available. For an incomplete identity created before any inbox existed, stop the affected Pi launches, set the incomplete record aside, and reopen the original file.

The active process registration is revoked when Pi switches sessions, so a different live Pi process can resume the original session without waiting for the old process to exit. The MCP child verifies its launch credential against the registration in ACC's data home. After takeover, tools that act on that session verify the current launch in the store. A superseded launch stays retired even after its successor finishes. A missing or unsafe wake record disables live delivery and leaves the verified durable inbox available.

The captured Pi-to-Pi exchange completed in both directions without input in the receiving session.

In a separate local experimental run with Pi 1.8.0 and Codex 0.174.0 on
Windows x64, Pi sent a request that Codex App Server accepted. The Codex
session acknowledged it by replying with the requested check string, and Pi
retrieved that reply through its ACC inbox. A separate Codex-to-Pi question
stayed queued with `recipient_unavailable`; Pi retrieved and answered it
through the durable inbox. This verifies cross-client messaging and the
fallback, not a native Codex-to-Pi wake or a run of the packed candidate.

## Limits

- Native delivery is experimental and applies only to Pi sessions that load the ACC extension.
- Offline sessions keep messages in the durable ACC inbox.
- The first enrollment of a session ID is trusted as it comes. A local process of the same user that knows the ID of a session ACC has never seen can enroll another file with it first. The original session then gets a separate inbox without live delivery, and no existing inbox becomes readable. Same-user local processes are outside ACC's trust boundary, and a session started with the extension enrolls at once.
- `delivery.replyRoute` is false; replies are ordinary ACC messages.
- This capture does not establish delivery latency, remote-machine transport, or support for Pi versions below 1.8.0.
