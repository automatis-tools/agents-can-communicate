# Pi fixtures

The hook payloads were captured on 2026-12-16 from Pi 1.8.0 in RPC mode on macOS arm64, with a
local stand-in for the model and a recorder in place of `acc-hook`. Paths, identifiers and
credentials are neutral placeholders. `tool_call-edit.json` is used by the tests only and is not
packed.

`delivery/pi-1.8.0.json` is the passing live-delivery capture from a packed candidate, with
interactive Pi sessions and a real model. The adjacent `-product-evidence.json` keeps only closed
delivery facts and the SHA-256 of that candidate. It holds no prompt, answer, transcript, path or
token.

`pi-loopback-wake-1.8.0.json` is the first observation, made on 2026-12-06 on Windows x64 with a
development build. It is kept for history. The certification no longer refers to it, and it is not
packed.
