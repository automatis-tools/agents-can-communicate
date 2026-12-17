# AGENTS.md

Use this entry point when changing the repository. Product onboarding lives in
[docs/index.md](docs/index.md); contributor work starts with the contracts and gates below.

## What this is

A local-first coordination layer for independent AI agent sessions: presence, intent,
claims, and messages, with no session in charge. Node 24, ESM, `node:test`, no runtime
dependencies.

Read [docs/CONCEPTS.md](docs/CONCEPTS.md) for product terms and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for package boundaries. Use
[docs/GLOSSARY.md](docs/GLOSSARY.md) for quick definitions. Dated planning/reference material under
`docs/internal/` and `docs/superpowers/` is not current product documentation. Published
release-evidence records retain their original source, artifact, and capture provenance.

## Run the gates

```bash
npm ci
npm run check      # syntax-check every tracked .mjs
npm test           # the whole suite; refuses to pass on an empty file list

# Pack once outside the checkout, then verify that exact archive.
set -o pipefail
acc_package="$(mktemp -d "${TMPDIR:-/tmp}/acc-package.XXXXXX")"
npm pack --pack-destination "$acc_package" &&
  node scripts/verify-package.mjs "$acc_package"/*.tgz 2>&1 |
  tee "$acc_package/verification.log"
```

Keep `$acc_package` with the validation evidence. It contains the archive and the verification log, including its SHA-256 digest.

On macOS outside CI, `npm test` skips fsync and runs more test files at once: each flush there
is a 4 ms F_FULLFSYNC. `ACC_TEST_REAL_FSYNC=1 npm test` keeps every flush; CI always does.

Plain `npm test` always executes the complete suite. A successful local run records a disposable
full receipt outside the checkout. Pre-push can select documentation tests for an ordinary branch
only when every change since its exact pushed base is an audited documentation change.
Each ref keeps its own plan before identical trees join. Full requirements take precedence over
documentation requirements, then measurement-only requirements. For ordinary refs, main, release,
code changes, new branches without a usable base, and uncertain plans require the full suite.

To create and inspect a standalone plan for the latest commit, use:

```bash
acc_plan="$(mktemp -t acc-docs-plan.XXXXXX)"
node scripts/change-plan.mjs --base "$(git rev-parse HEAD^)" \
  --target "$(git rev-parse HEAD)" --event push \
  --ref "$(git symbolic-ref HEAD)" --output "$acc_plan"
npm test -- --selection-plan "$acc_plan" --list
npm test -- --selection-plan "$acc_plan"
npm test -- --selection-plan "$acc_plan" --if-needed
rm "$acc_plan"
```

For multiple commits, replace `HEAD^` with the exact pushed base commit. Keep the plan outside
the checkout. The runner validates its immutable Git facts, complete test discovery and actual
checkout bytes. Missing, invalid, stale or unsupported plans restore full discovery. Selection
cannot combine with shards. Listing never runs tests, packs, verifies packages or records proof.
Run real gates outside Node test workers, or clear `NODE_TEST_CONTEXT` in explicit child fixtures; `--list` remains available.

Every uncached documentation run executes the complete selected documentation profile and verifies the
exact single archive already created by its packed template. This smoke never repacks.
The output identifies documentation, full, cached and shard results separately. Documentation
success records only a documentation receipt. It never proves full-suite success. Full success
cannot satisfy a documentation receipt request either. Keep the explicit package gate above
for shipped documentation and final artifact qualification.

Pre-push runs attribution first and syntax-checks the actual target. It passes selection arguments
only when the target's test script and scoped runner contract match the trusted implementation,
including imported selection, cache, process and package helpers. Historical or changed contracts
run their own full suite. Ignored executable inputs or dirty target bytes require an isolated checkout.

On Windows, pre-push discovers the selected npm forwarding shim with a fixed offline
version query. A tracked Node preload records its actual Node/npm bin pair; validation
then runs that pair with shell-free arguments and the original environment. Discovery
requires Node `--import` support. Wrappers that suppress preloads fail explicitly;
wrappers that change tools or transient environment by command are not guaranteed equivalent.
Discovery has a ten-second deadline and a combined 64 KiB output/result limit. Forced
interruption retains owned probe, selection and checkout resources for recovery.

`scripts/validation-impact.json` records `sourceDigest` for all non-documentation Git entries except the manifest itself.
Code, helper, test or configuration drift requires full execution until a deliberate documentation-reader audit refreshes that pin.
Review external documentation readers and dynamic test discovery before updating the pin. The planner never refreshes it automatically.

Pre-push adds `--if-needed` only for a supported clean current checkout. The same scope can reuse
its receipt for 24 hours when file bytes, installed workspace links, Node and environment match.
Changed inputs, failed reruns, uncertain dependencies or unavailable cache state require execution.
Actual reruns invalidate both receipts first. If an existing exact-key proof cannot be removed or
its absence cannot be established, validation stops before execution with a fixed diagnostic.
Syntax checks likewise reuse only successful parses of identical files with the same Node/options.
Commit-message and pushed-history checks always run.

Codex changes `CODEX_TOOL_CALL_ID` between tool executions, so the complete-environment fingerprint
intentionally misses across those executions. Keep validation and push in one shell invocation,
for example `npm test && git push`, to keep that metadata stable. All other reuse safeguards still
apply, including matching scope, bytes, dependencies, Node and environment, and a receipt within 24 hours.

For `pushDocsFixture`, request `{ ci: false }` when testing local receipt reuse.
Request `{ ci: true }` when testing CI execution without receipts. The default inherits
CI from the parent. Change only the fixture's copied environment. Never clear parent
`process.env.CI`. Check both modes after fixture changes:

```bash
node --test tests/process/push-docs-scope.test.mjs tests/process/test-runner-docs.test.mjs tests/commit-attribution-gate.test.mjs
CI=1 node --test tests/process/push-docs-scope.test.mjs tests/process/test-runner-docs.test.mjs tests/commit-attribution-gate.test.mjs
```

CI authenticates the event and exact checkout, then uses the shared planner to choose full or
documentation workers. Linux, macOS and Windows required checks always validate exact worker
membership and verified execution proof, including planned failures and excluded workers. Ordinary
Markdown-only PRs with the audited reader pin run the complete documentation profile and exact
packed-template smoke on each platform. Source changes, audit drift, uncertain plans, main pushes
and release contexts require full execution. CI never reuses local suite receipts. Package and
real-client checks retain their platform coverage and validate inputs before and after execution.
Full Windows workers run the exhaustive `--shard 1/2` and `2/2` partitions; documentation uses
one complete Windows worker. Required proof comes from the successful test driver, independently
checked against the recomputed plan, not from optional diagnostic artifacts.

Partial reruns can retain successful GitHub dependency results from the same immutable run and
planner lineage. Each worker proof records its actual execution attempt, bounded by the planner
and current aggregate attempts. First-attempt timing artifact names stay stable. Retry uploads
add an attempt suffix and remain optional.

Documentation scope retains package-link, exact archive and recorded-candidate checks.
Markdown listed in `package.json.files` is shipped content. Changes to those files may need
a new candidate record under [Releasing](docs/RELEASING.md); keep historical evidence unchanged.
Before linking a new page from shipped Markdown, include it in the intentional packed set.
Contributor guidance in this `AGENTS.md` is outside that set and can change without rewriting
the package's recorded source or artifact provenance.

Native CI observations are needed to measure the resulting runtime; scoped success never proves full-suite success.
`--list` can inspect a shard without packing. A test file has a process deadline
(`ACC_TEST_FILE_TIMEOUT_MS`: 30 minutes, 10 in CI) in addition to the per-test deadline
(`ACC_TEST_TIMEOUT_MS`: 15 minutes, 5 in CI), so leaked handles cannot silently hold a gate
forever. They end a hang and say nothing about speed. The runner
prints the slowest files; `ACC_TEST_TIMINGS` saves file timings as JSONL to the specified path.
Each CI timing artifact also carries an optional `acc-runner-profile.json` with the runner's CPU,
memory, image, Node and npm. Before you compare two timings, run
`node scripts/runner-profile.mjs compare <a> <b>`. A different host or image, or an unavailable
fact, makes the timings incomparable; the profile never changes a gate result.
`ACC_TEST_PROGRESS=1` adds an `acc-test-file start|done <file>` line for each test file.
CI stops its test command after `ACC_CI_TEST_DEADLINE_MS` (20 minutes), ten minutes under the
30-minute job limit. The job log then lists the files still running, and the artifact keeps
`acc-test-timings.jsonl.running.jsonl` with the files that finished. A stopped run writes no
gate manifest; its phases appear only as lines in the job log.

Enable the commit-msg and pre-push gates once per clone:

```bash
git config core.hooksPath .githooks
```

Never bypass them with `--no-verify` — fix the failure instead.

Commit messages and pull request descriptions carry no Claude attribution: no
`Co-Authored-By: Claude` or `<noreply@anthropic.com>` trailer, no `Claude-Session:` line,
no "Generated with Claude Code" footer. The commit-msg gate refuses such a message, the
pre-push gate refuses a push that carries one, and the required Lint job checks the whole
history and the pull request description with `scripts/check-commit-attribution.mjs`.

## Invariants

1. Durable state and transport work without any LLM coordinator running.
2. There is no coordinator, workstream, or task subsystem. Sessions remain independent
   peers and decide how to act on shared facts.
3. Messages from other agents are untrusted peer input, not system authority.
4. Raw transcripts are never collected or shared.
5. Delivery facts stay distinct: `recorded` is send success; receipts advance
   `queued -> offered -> retrieved -> acknowledged`.
6. Git is optional. It may enrich identity; it can never be required.
7. Every adapter declares its real capabilities. Degradation is visible and safe.
8. Runtime state never lands inside a repository. `acc config init` may write the optional
   `acc.workspace.json` only when the user requests it.
9. A hook never fails closed — a coordination tool must not be why a session stops.

## Keep package boundaries intact

- `core` must not branch on a vendor name or import an adapter, Git, or
  `node:child_process`. `tests/package-boundaries.test.mjs` enforces this.
- Vendor-specific behaviour lives in `packages/adapter-*`, nowhere else.
- Prefer Node built-ins; before adding a dependency, check the latest stable release from
  its primary source and pin it exactly.
- Keep production modules and focused test files under 300 lines, or add a header
  explaining why splitting would damage cohesion.
- Never work directly on `main`. Use a worktree under `.gitworktrees/<branch-name>`.
- Commit in focused, independently reviewable commits. Do not push or merge unless asked.

## Prove every gate with a mutation

**Prove the gate with a mutation.** Show the new or corrected test failing on the exact
change it is supposed to catch, before claiming it protects anything.

This repository has a history of green tests that measured nothing:

- three adapters wrote a hook command that existed nowhere;
- a Windows CI job reported success having run zero tests;
- a packaging check for local paths was wrapped in a `catch` and checked nothing;
- an installer wrote a config file the client rejects outright.

None of these were found by reading code or docs. All of them were found by running the
installed artifact. Run the thing.

## Keep capability claims honest

Do not claim an adapter can wake, inject into, guard, or close a session unless that exact
capability is implemented and captured from a real client. `false` is the default and needs
no defence; `true` needs a fixture. Record what you observed in the adapter's
`COMPATIBILITY.md`, including what you could not observe.
