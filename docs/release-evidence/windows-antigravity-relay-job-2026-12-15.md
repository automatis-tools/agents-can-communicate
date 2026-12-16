# The Antigravity relay on Windows outlives its start command: development evidence

This records the fix for #461 and its development candidate. It is not a published release.

## Cause

Antigravity's tool shell on Windows runs a command inside a job with
`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`. Node's detached spawn stays in that job. The relay printed
its ready line and died when the start command returned, and `acc doctor` then reported the
session unbound. Breakaway does not help: a nested job can accept the flag and the child still
dies when the outer job closes.

`Win32_Process.Create` starts a helper outside the caller's job, and the helper starts the relay.
The caller checks the helper's process id before it sends the endpoint, and the helper checks the
pipe's server before it reads a command. The helper keeps the relay only after the caller has
acknowledged the ready line; one deadline covers the whole exchange.

Start also took any live registered pid for the relay. It now checks the command line and asks the
registered endpoint with that registration's nonce, through the same pipe check and request that
every send uses. When a shell's sandbox refuses the connection, start reads the registration again:
while its lease is current, it says that it could not check the relay and starts nothing.

## Development candidate

- Source: clean commit `aac3152111f4f3ad3d7a4d61b0dcb589678be019`.
- `agents-can-communicate-0.16.0.tgz`, 688,216 bytes, 403 files.
- SHA-256: `aff792d459248b78f48e86cddc676f7c0b3085b4f9a7786604f63b863a3cf634`.
- The exact archive passed `scripts/verify-package.mjs` on macOS with no client on PATH.

## Tests

`packages/adapter-antigravity/test/relay-start-win.test.mjs`, on Windows only:

- a detached spawn dies when its kill-on-close job closes;
- the relay started from that job is outside it and still alive;
- the endpoint is on the relay's stdin and on no command line;
- a start that gives up, and a caller that closes the pipe without an acknowledgement, leave no
  relay running;
- the helper runs no command that another process's pipe offers.

`packages/adapter-antigravity/test/relay-serves.test.mjs`:

- a reused pid, a dead pid and another registration's nonce do not serve the conversation; the
  nonce case failed with the answer check removed;
- a refused connection reads as unverified while the registration on disk has a current lease,
  and as a dead relay after the lease lapses; it failed with the two answered alike, and with
  the lease taken from the earlier listing.
