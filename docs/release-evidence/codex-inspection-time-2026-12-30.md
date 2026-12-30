# Time for the Codex service inspection: development evidence

This records the change and its development candidate. It is not a published release.

## The defect

`real clients · windows-latest` failed in the runs 50696854896 (2026-12-20) and 52701095835 (2026-12-30), and passed
when it was repeated. ACC reported `service_inspection_failed`: "Codex CLI service preparation could not be inspected".
That text comes only from `packages/installer/src/detect.mjs`. The Codex adapter catches its own errors, so a
timeout is what was left to cause it. The whole inspection had the three seconds of one version probe.

## Measurement

Six `windows-latest` runners, Codex 0.165.0, a new Codex home, five inspections in a row on each. The access lists
were read, and then taken as private, because the runner's directories are writable by every user.

| Inspection | Total |
|---|---|
| First on each runner | 1,529 · 1,617 · 1,642 · 1,677 · 2,969 · 4,560 ms |
| The 24 others | 886 to 1,533 ms |

In the two slow ones the first `codex --version` took 1,916 and 3,078 ms. Reading the access lists took 323 to 747 ms,
twice in each inspection. A first install on Windows can therefore meet the limit with a healthy Codex.

## Tests

- `packages/installer/test/service-setup-detect.test.mjs`: an inspection of 20 seconds succeeds, on a mocked clock; a
  timeout has its own reason and names the setting; the longest timer that Node holds is not passed.
- `packages/adapter-codex/test/service-setup.test.mjs`: a failed system call is named with its path and code.

## Development candidate

- Source: clean commit `dbbed362918275ec69e47a4da45e7faf42c23ce2`.
- `agents-can-communicate-0.20.0.tgz`, 762,259 bytes, 436 files.
- SHA-256: `ade2fe3be7899b31df848f5f2488ac7628c8dfcb66fbe0bda96d854b7451f18f`.
- The exact archive passed `scripts/verify-package.mjs`.
