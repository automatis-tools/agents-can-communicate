import assert from "node:assert/strict";
import { mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { projectContext, projectContextResult } from "@agents-can-communicate/adapter-sdk";
import { recordInstall } from "@agents-can-communicate/installer";

import { canonicalTarget, covers, resourceFor, runHook as runHookOnBudget }
  from "../src/runner.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";
import { serviceAfterHook } from "../../../tests/helpers/hook-service.mjs";
import { slowClock } from "../../../tests/helpers/slow-clock.mjs";

// Kept cohesive above 300 lines because these tests share one real hook/store
// harness and jointly prove its fail-open lifecycle, guard, and turn-delivery
// boundary; splitting would duplicate the composition root under test.

// Two adapters whose deny shapes disagree, because that disagreement is the
// point: the runner must speak each client's own contract, and a shape borrowed
// from the other one denies nothing at all.
const platform = `${process.platform}-${process.arch}`;
// No case here is about the hook's budget, so a loaded machine must not spend it:
// a hook past its budget fails open, and the case would fail on machine speed.
const runHook = options => runHookOnBudget({ budgetMs: 30_000, ...options });
const pass = (client, version, capability) => ({ client, version, platform,
  capability, result: "pass" });

const kimi = {
  id: "kimi",
  client: { command: "kimi", certificationName: "kimi", versionArgs: ["--version"] },
  capabilities: { guards: { beforeWrite: true, beforeShell: true },
    delivery: { nextTurn: true } },
  certification: { evidence: ["guards.beforeWrite", "guards.beforeShell", "delivery.nextTurn"]
    .map(capability => pass("kimi", "0.36.1", capability)) },
  normalizeHook: payload => payload,
  denyOutcome: reason => ({ stdout: JSON.stringify({ hookSpecificOutput: {
    hookEventName: "PreToolUse", permissionDecision: "deny",
    permissionDecisionReason: reason } }), stderr: "", exitCode: 0 }),
  injectOutcome: context => ({ stdout: context, stderr: "", exitCode: 0 }),
  renderContext: sync => `${sync.roster?.length ?? 0} peers`,
};

const gemini = {
  id: "gemini_cli",
  client: { command: "gemini", certificationName: "gemini-cli", versionArgs: ["--version"] },
  capabilities: { guards: { beforeWrite: true, beforeShell: true } },
  certification: { evidence: ["guards.beforeWrite", "guards.beforeShell"]
    .map(capability => pass("gemini-cli", "0.37.0", capability)) },
  normalizeHook: payload => payload,
  denyOutcome: reason => ({ stdout: JSON.stringify({ decision: "block", reason }),
    stderr: "", exitCode: 0 }),
  injectOutcome: context => ({ stdout: JSON.stringify({ hookSpecificOutput: {
    hookEventName: "BeforeAgent", additionalContext: context } }),
    stderr: "", exitCode: 0 }),
  renderContext: sync => `${sync.roster?.length ?? 0} peers`,
};

const ADAPTERS = { kimi, gemini_cli: gemini };

// A native adapter whose handshake succeeds, used to prove the runner attaches
// and retries a native binding without reaching a real vendor process.
function nativeHookAdapter(onBind = () => {}, policySource) {
  return {
    id: "native",
    client: { command: "native-client", certificationName: "native-client",
      versionArgs: ["--version"] },
    capabilities: { delivery: { livePush: true } },
    certification: { evidence: [pass("native-client", "2.1.258", "delivery.livePush")] },
    nativeDelivery: { minimum: "2.1.258",
      anchors: [{ version: "2.1.258", protocolContract: "native-v1" }], knownBad: [],
      activationKinds: ["native-service"],
      ...(policySource === undefined ? {} : { policySource }) },
    normalizeHook: payload => payload,
    denyOutcome: reason => ({ stdout: "", stderr: reason, exitCode: 2 }),
    injectOutcome: context => ({ stdout: context, stderr: "", exitCode: 0 }),
    renderContext: sync => `${sync.roster?.length ?? 0} peers`,
    offerMessage: async () => ({ accepted: true, transport: "native", clientVersion: "2.1.258" }),
    probeNativeDelivery: async () => ({ supported: true, clientVersion: "2.1.258",
      protocolContract: "native-v1", executableFingerprint: null, modes: ["livePush"],
      reasonCode: null }),
    planNativeActivation: async () => ({ eligible: false, reasonCode: "unsupported_shell",
      mechanisms: [] }),
    bindNativeSession: async input => {
      onBind(input);
      return { supported: true, clientVersion: "2.1.258", protocolContract: "native-v1",
        modes: ["livePush"], opaqueEndpointRef: "native-endpoint-secret",
        leaseUntil: new Date(Date.now() + 60_000).toISOString(), reasonCode: null };
    },
  };
}

async function workspace(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-hook-")));
  const dataHome = await realpath(await mkdtemp(path.join(tmpdir(), "acc-data-")));
  t.after(() => Promise.all([removeFixture(root),
    removeFixture(dataHome)]));
  return { root, dataHome };
}

const event = (kind, extra = {}) => ({ kind, sessionId: "harness-session-1",
  cwd: extra.cwd, model: null, parentSessionId: null, tool: null, targets: [], ...extra });

// A test that reads the machine's live process table is a test whose result
// depends on what happens to be running, not on the hook behaviour this file
// is about. Every call site below defaults to this, so `sessionStart` resolves
// pid to null deterministically; the two tests that care about pid resolution
// supply their own table and override it.
const noProcessTable = async () => new Map();
const testProbe = async adapter => ({ kimi: "0.36.1", gemini: "0.37.0",
  codex: "0.147.0" })[adapter.client?.command] ?? null;

const run = (adapterId, payload, { root, dataHome }, options = {}) =>
  runHook({ includeSessions: true, adapterId, payload: { ...payload, cwd: payload.cwd ?? root },
    adapters: ADAPTERS, dataHome, readProcessTable: noProcessTable,
    probeClientVersion: testProbe, ...options });

test("sessionStart attaches, and a later hook reuses that same session", async t => {
  const place = await workspace(t);

  const started = await run("kimi", event("sessionStart"), place);
  assert.equal(started.exitCode, 0);

  // The attaching process is gone by the time the next hook runs. If the
  // binding did not survive, this would open a second session and orphan the
  // first - which looks like it is working right up until presence is wrong.
  const beat = await run("kimi", event("heartbeat"), place);

  assert.equal(beat.exitCode, 0);
  assert.equal(beat.sessions.length, 1);
  assert.equal(beat.sessions[0].sessionId, started.accSessionId);
});

test("a heartbeat with no prior attach does not invent a session", async t => {
  const place = await workspace(t);

  const beat = await run("kimi", event("heartbeat"), place);

  assert.equal(beat.exitCode, 0, "a missing binding must not break the session");
  assert.deepEqual(beat.sessions, []);
});

test("a genuine beforeTurn recovers when startup left no binding", async t => {
  const place = await workspace(t);

  const first = await run("kimi", event("beforeTurn"), place);
  const second = await run("kimi", event("beforeTurn"), place);
  const [owner] = first.sessions;

  assert.equal(first.failed, undefined, first.reason);
  assert.equal(typeof owner.sessionId, "string");
  assert.match(first.stdout, new RegExp(`--session ${owner.sessionId}`));
  assert.equal(second.accSessionId, undefined, "an ordinary turn should reuse its binding");
  assert.match(second.stdout, new RegExp(`--session ${owner.sessionId}`));
  assert.deepEqual(second.sessions.map(session => session.sessionId), [owner.sessionId]);
});

test("tool and unknown hooks with no binding never invent an owner", async t => {
  const place = await workspace(t);

  for (const kind of ["beforeTool", "afterTool", "unknown"]) {
    const result = await run("kimi", event(kind, { sessionId: `missing-${kind}` }), place);
    assert.equal(result.exitCode, 0);
    assert.equal(result.accSessionId, undefined);
    assert.deepEqual(result.sessions, []);
  }
});

test("a corrupt binding remains an error when beforeTurn recovery is available", async t => {
  const place = await workspace(t);
  const started = await run("kimi", event("sessionStart"), place);
  const bindings = path.join(started.service.store.root, "bindings");
  const [name] = await readdir(bindings);
  await writeFile(path.join(bindings, name), "{broken");
  const service = await serviceAfterHook(started);
  const before = await service.collectStatus({ workspaceId: service.store.workspaceId });

  const result = await run("kimi", event("beforeTurn"), place);
  const after = await service.collectStatus({ workspaceId: service.store.workspaceId });

  assert.equal(result.exitCode, 0);
  assert.equal(result.failed, true);
  assert.match(result.reason, /binding.*valid JSON/);
  assert.deepEqual(after.participants, before.participants);
});

test("beforeTool denies a write into another session's guarded claim", async t => {
  const place = await workspace(t);
  const peer = await run("kimi", event("sessionStart",
    { sessionId: "peer-session" }), place);
  const service = await serviceAfterHook(peer);
  await service.acquireClaim({ sessionId: peer.accSessionId,
    generation: peer.generation, resource: "file:packages/core/**",
    mode: "exclusive", enforcement: "guarded", reason: "porting the store" });

  await run("kimi", event("sessionStart"), place);
  const guarded = await run("kimi", event("beforeTool", { tool: "Write",
    targets: [path.join(place.root, "packages/core/store.mjs")] }), place);

  assert.equal(guarded.decision, "deny");
  // The client's own shape, not a portable-looking one.
  assert.equal(JSON.parse(guarded.stdout).hookSpecificOutput.permissionDecision, "deny");
  // The reason names the resource and who holds it, so the blocked agent can
  // say something useful instead of retrying blindly.
  const said = JSON.parse(guarded.stdout).hookSpecificOutput.permissionDecisionReason;
  assert.match(said, /file:packages\/core\/\*\*/);
  assert.equal(said.includes(peer.accSessionId), true, "the reason does not name the owner");
});

test("each client is denied in its own shape", async t => {
  const place = await workspace(t);
  const peer = await run("kimi", event("sessionStart", { sessionId: "peer" }), place);
  const service = await serviceAfterHook(peer);
  await service.acquireClaim({ sessionId: peer.accSessionId,
    generation: peer.generation, resource: "file:src/**", mode: "exclusive",
    enforcement: "guarded", reason: "held" });
  await run("gemini_cli", event("sessionStart"), place);

  const denied = await run("gemini_cli", event("beforeTool", { tool: "write_file",
    targets: [path.join(place.root, "src/a.mjs")] }), place);

  // Gemini ignores the shape Kimi acts on. Emitting the wrong one here would
  // let every guarded write through while reporting protection.
  assert.equal(JSON.parse(denied.stdout).decision, "block");
});

test("a session is not blocked by its own claim", async t => {
  const place = await workspace(t);
  const mine = await run("kimi", event("sessionStart"), place);
  const service = await serviceAfterHook(mine);
  await service.acquireClaim({ sessionId: mine.accSessionId,
    generation: mine.generation, resource: "file:src/**", mode: "exclusive",
    enforcement: "guarded", reason: "mine" });

  const allowed = await run("kimi", event("beforeTool", { tool: "Write",
    targets: [path.join(place.root, "src/a.mjs")] }), place);

  assert.equal(allowed.decision, "allow");
});

test("an advisory claim does not block, it informs", async t => {
  const place = await workspace(t);
  const peer = await run("kimi", event("sessionStart", { sessionId: "peer" }), place);
  const service = await serviceAfterHook(peer);
  await service.acquireClaim({ sessionId: peer.accSessionId,
    generation: peer.generation, resource: "file:src/**", mode: "exclusive",
    enforcement: "advisory", reason: "just looking" });
  await run("kimi", event("sessionStart"), place);

  const allowed = await run("kimi", event("beforeTool", { tool: "Write",
    targets: [path.join(place.root, "src/a.mjs")] }), place);

  // Enforcement is declared per claim. Blocking on an advisory claim would
  // enforce something its owner explicitly did not ask for.
  assert.equal(allowed.decision, "allow");
});

test("a command the guard cannot read declares no target, so nothing matches", async t => {
  const place = await workspace(t);
  const peer = await run("kimi", event("sessionStart", { sessionId: "peer" }), place);
  const service = await serviceAfterHook(peer);
  await service.acquireClaim({ sessionId: peer.accSessionId,
    generation: peer.generation, resource: "file:src/**", mode: "exclusive",
    enforcement: "guarded", reason: "held" });
  await run("kimi", event("sessionStart"), place);

  const allowed = await run("kimi", event("beforeTool", { tool: "Bash", targets: [] }), place);

  // Honest rather than convenient: a command whose write positions the adapter
  // could not read arrives with no targets, and the runner does not invent one.
  // The commands it can read arrive with targets and are matched like any edit.
  assert.equal(allowed.decision, "allow");
  assert.equal(allowed.unguarded, true);
});

test("a path outside the workspace is not silently treated as inside it", async t => {
  const place = await workspace(t);
  const peer = await run("kimi", event("sessionStart", { sessionId: "peer" }), place);
  const service = await serviceAfterHook(peer);
  await service.acquireClaim({ sessionId: peer.accSessionId,
    generation: peer.generation, resource: "file:src/**", mode: "exclusive",
    enforcement: "guarded", reason: "held" });
  await run("kimi", event("sessionStart"), place);

  const allowed = await run("kimi", event("beforeTool", { tool: "Write",
    targets: ["/etc/src/a.mjs"] }), place);

  // /etc/src/a.mjs is not this workspace's src/. Relativising it carelessly
  // would produce "src/a.mjs" and block a write the claim never covered.
  assert.equal(allowed.decision, "allow");
});

test("beforeTurn supplies its own arguments before peers appear", async t => {
  const place = await workspace(t);
  const started = await run("kimi", event("sessionStart"), place);

  const solo = await run("kimi", event("beforeTurn"), place);
  assert.ok(solo.stdout.includes(`--session ${started.accSessionId}`));
  assert.ok(solo.stdout.includes(`--generation ${started.generation}`));
  assert.equal(solo.stdout.trim().split("\n").length, 1);

  await run("kimi", event("sessionStart", { sessionId: "peer" }), place);
  const withPeer = await run("kimi", event("beforeTurn"), place);

  assert.equal(withPeer.stdout.length > 0, true);
  assert.equal(withPeer.exitCode, 0);
});

test("sessionEnd closes the session and drops the binding", async t => {
  const place = await workspace(t);
  const started = await run("kimi", event("sessionStart"), place);

  await run("kimi", event("sessionEnd"), place);
  const after = await run("kimi", event("heartbeat"), place);

  assert.equal(after.exitCode, 0);
  assert.deepEqual(after.sessions, [], "the binding outlived the session it named");
  assert.equal(typeof started.accSessionId, "string");
});

test("sessionEnd keeps the client's end reason on the closed session", async t => {
  const place = await workspace(t);
  const started = await run("kimi", event("sessionStart"), place);
  await run("kimi", event("sessionStart", { sessionId: "peer" }), place);

  const ended = await run("kimi", event("sessionEnd", { endReason: "clear" }), place);

  const service = await serviceAfterHook(ended);
  const located = await service.locateSession(started.accSessionId);
  assert.equal(located.record.state, "closed");
  assert.equal(located.record.extensions?.endReason, "clear");
});

test("an internal failure never breaks the session it is hooked into", async t => {
  const place = await workspace(t);
  const broken = { ...kimi, normalizeHook: () => { throw new Error("boom"); } };

  const result = await runHook({ includeSessions: true, adapterId: "kimi", payload: event("beforeTool"),
    adapters: { kimi: broken }, dataHome: place.dataHome,
    readProcessTable: noProcessTable });

  // A coordination tool must never be the reason someone's session stops
  // working. Failing open is the only acceptable direction here.
  assert.equal(result.exitCode, 0);
  assert.equal(result.decision, "allow");
  assert.equal(result.failed, true);
});

test("an unknown adapter fails open rather than guessing a contract", async t => {
  const place = await workspace(t);

  const result = await run("nonexistent", event("beforeTool"), place);

  assert.equal(result.exitCode, 0);
  assert.equal(result.decision, "allow");
  assert.equal(result.failed, true);
});

test("nothing about the conversation is written anywhere", async t => {
  const place = await workspace(t);
  await run("kimi", event("sessionStart",
    { prompt: "a secret plan", transcript_path: "/tmp/t.jsonl" }), place);

  const beat = await run("kimi", event("heartbeat"), place);

  const stored = JSON.stringify(beat.sessions);
  assert.equal(stored.includes("secret plan"), false);
  assert.equal(stored.includes("t.jsonl"), false);
});

test("path mapping refuses anything that is not inside the workspace", () => {
  // Checked directly, because the end-to-end version of this proves nothing:
  // an escaping path relativises to `../..` segments that match no claim
  // anyway, so the test passes whether the guard is there or not.
  assert.equal(resourceFor("/ws", "/ws/src/a.mjs"), "file:src/a.mjs");
  assert.equal(resourceFor("/ws", "src/a.mjs"), "file:src/a.mjs");

  assert.equal(resourceFor("/ws", "/etc/passwd"), null);
  // A sibling whose name merely starts with the root's. A `startsWith` check -
  // the obvious way to write this - would call it inside.
  assert.equal(resourceFor("/ws", "/ws-backup/src/a.mjs"), null);
  assert.equal(resourceFor("/ws", "/ws"), null);
});

test("claim coverage is per segment, not by string prefix", () => {
  // `file:srcx/a.mjs` starts with `src` as text and is a different directory.
  assert.equal(covers("file:src/**", "file:src/a.mjs"), true);
  assert.equal(covers("file:src/**", "file:src/deep/a.mjs"), true);
  assert.equal(covers("file:src/**", "file:src"), true);
  assert.equal(covers("file:src/**", "file:srcx/a.mjs"), false);
  assert.equal(covers("file:src/a.mjs", "file:src/a.mjs"), true);
  assert.equal(covers("file:src/a.mjs", "file:src/b.mjs"), false);
});

test("a client that denies by exit code is served that way, not with JSON", async t => {
  const place = await workspace(t);
  // Codex has no structured reply at all: it denies by exiting 2 with the
  // reason on stderr. A runner that only knows how to print JSON would report
  // protection while letting every guarded write through on that client.
  const codex = { id: "codex",
    client: { command: "codex", certificationName: "codex-cli" },
    capabilities: { guards: { beforeWrite: true } },
    certification: { evidence: [pass("codex-cli", "0.147.0", "guards.beforeWrite")] },
    normalizeHook: payload => payload,
    denyOutcome: reason => ({ stdout: "", stderr: reason, exitCode: 2 }),
    renderContext: () => "" };
  const adapters = { ...ADAPTERS, codex };

  const peer = await runHook({ includeSessions: true, adapterId: "kimi", adapters, dataHome: place.dataHome,
    readProcessTable: noProcessTable, probeClientVersion: testProbe,
    payload: event("sessionStart", { sessionId: "peer", cwd: place.root }) });
  const service = await serviceAfterHook(peer);
  await service.acquireClaim({ sessionId: peer.accSessionId,
    generation: peer.generation, resource: "file:src/**", mode: "exclusive",
    enforcement: "guarded", reason: "held" });
  await runHook({ includeSessions: true, adapterId: "codex", adapters, dataHome: place.dataHome,
    readProcessTable: noProcessTable, probeClientVersion: testProbe,
    payload: event("sessionStart", { cwd: place.root }) });

  const denied = await runHook({ includeSessions: true, adapterId: "codex", adapters, dataHome: place.dataHome,
    readProcessTable: noProcessTable, probeClientVersion: testProbe,
    payload: event("beforeTool", { tool: "apply_patch", cwd: place.root,
      targets: [path.join(place.root, "src/a.mjs")] }) });

  assert.equal(denied.decision, "deny");
  assert.equal(denied.exitCode, 2, "the deny did not reach the client");
  assert.equal(denied.stdout, "");
  assert.match(denied.stderr, /file:src/);
});

test("attach declares what the adapter proved, not that it is an adapter", async t => {
  const place = await workspace(t);
  const guarding = { ...kimi, capabilities: { guards: { beforeWrite: true },
    lifecycle: { sessionEnd: true } }, certification: { evidence: [
    pass("kimi", "0.36.1", "guards.beforeWrite"),
    pass("kimi", "0.36.1", "lifecycle.sessionEnd"),
  ] } };
  const blind = { ...kimi, id: "blind",
    capabilities: { guards: { beforeWrite: false }, lifecycle: { sessionEnd: false } } };
  const adapters = { kimi: guarding, blind };

  await runHook({ includeSessions: true, adapterId: "kimi", adapters, dataHome: place.dataHome,
    readProcessTable: noProcessTable, probeClientVersion: testProbe,
    payload: event("sessionStart", { sessionId: "a", cwd: place.root }) });
  const after = await runHook({ includeSessions: true, adapterId: "blind", adapters, dataHome: place.dataHome,
    readProcessTable: noProcessTable, probeClientVersion: testProbe,
    payload: event("sessionStart", { sessionId: "b", cwd: place.root }) });

  const byHarness = Object.fromEntries(after.sessions.map(s => [s.harness, s]));
  assert.equal(byHarness.kimi.enforcement, "guarded");
  assert.equal(byHarness.kimi.lifecycle, "managed");
  // Kimi Code fires no SessionEnd and Codex cannot guard a shell edit; both are
  // real cases, and both have to read as the weaker thing on the roster.
  assert.equal(byHarness.blind.enforcement, "advisory");
  assert.equal(byHarness.blind.lifecycle, "manual");
});

test("the turn context names only a claim overlapping this session's published intent",
  async t => {
    const place = await workspace(t);
    const peer = await run("kimi", event("sessionStart", { sessionId: "peer" }), place);
    const service = await serviceAfterHook(peer);
    await service.acquireClaim({ sessionId: peer.accSessionId,
      generation: peer.generation, resource: "file:src/**", mode: "exclusive",
      enforcement: "guarded", reason: "porting" });

    const unguarded = { ...kimi, id: "unguarded",
      capabilities: { guards: { beforeWrite: false }, lifecycle: { sessionEnd: false } },
      renderContext: sync => (sync.attention ?? [])
        .map(item => `${item.kind}|${item.summary}`).join(" ") };
    const adapters = { ...ADAPTERS, unguarded };

    const mine = await runHook({ includeSessions: true, adapterId: "unguarded", adapters, dataHome: place.dataHome,
      readProcessTable: noProcessTable,
      payload: event("sessionStart", { cwd: place.root }) });
    await service.setIntent({ sessionId: mine.accSessionId,
      generation: mine.generation, summary: "editing src", mode: "edit",
      resourceHints: ["file:src/**"] });
    const turn = await runHook({ includeSessions: true, adapterId: "unguarded", adapters, dataHome: place.dataHome,
      readProcessTable: noProcessTable,
      payload: event("beforeTurn", { cwd: place.root }) });

    assert.match(turn.stdout, /file:src\/\*\*/);
    assert.match(turn.stdout, /claim_conflict/);
  });

test("a session is not warned about its own claim", async t => {
  const place = await workspace(t);
  // An adapter that renders the intent-aware attention path. Raw claims are no
  // longer supplied to the projector.
  const rendering = { ...kimi, id: "rendering",
    renderContext: sync => (sync.attention ?? []).map(item => item.summary).join(" ") };
  const adapters = { ...ADAPTERS, rendering };

  const mine = await runHook({ includeSessions: true, adapterId: "rendering", adapters,
    dataHome: place.dataHome, readProcessTable: noProcessTable,
    payload: event("sessionStart", { cwd: place.root }) });
  const service = await serviceAfterHook(mine);
  await service.acquireClaim({ sessionId: mine.accSessionId,
    generation: mine.generation, resource: "file:src/**", mode: "exclusive",
    enforcement: "guarded", reason: "mine" });
  await runHook({ includeSessions: true, adapterId: "rendering", adapters, dataHome: place.dataHome,
    readProcessTable: noProcessTable,
    payload: event("sessionStart", { sessionId: "peer", cwd: place.root }) });

  const turn = await runHook({ includeSessions: true, adapterId: "rendering", adapters,
    dataHome: place.dataHome, readProcessTable: noProcessTable,
    payload: event("beforeTurn", { cwd: place.root }) });

  // Telling a session to avoid the thing it deliberately reserved would be
  // exactly backwards.
  assert.doesNotMatch(turn.stdout, /file:src/);
});

/**
 * The leaf of a guarded path is usually the file the tool call is about to
 * create, so resolution has to work on a path that does not exist yet. These
 * drive an injected realpath rather than the filesystem, because the branch
 * that matters - how far up the walk goes - is otherwise invisible.
 */
// Absolute on this host: a drive-rooted path on Windows, `/…` elsewhere.
const abs = value => path.resolve(value);

const fakeRealpath = existing => async target => {
  if (existing.has(target)) return existing.get(target);
  const error = new Error(`ENOENT: ${target}`);
  error.code = "ENOENT";
  throw error;
};

test("a path whose leaf does not exist resolves through its deepest real parent", async () => {
  const resolve = fakeRealpath(new Map([[abs("/link/project"), abs("/real/project")]]));

  assert.equal(await canonicalTarget(resolve, abs("/link/project/src/store/index.mjs")),
    abs("/real/project/src/store/index.mjs"));
});

test("an existing path resolves outright", async () => {
  const resolve = fakeRealpath(new Map([[abs("/link/a.mjs"), abs("/real/a.mjs")]]));

  assert.equal(await canonicalTarget(resolve, abs("/link/a.mjs")), abs("/real/a.mjs"));
});

test("nothing resolvable leaves the path as given rather than inventing one", async () => {
  // Not a silent empty string: `resourceFor` still gets a real path to judge,
  // and rejects it if it is outside the workspace.
  assert.equal(await canonicalTarget(fakeRealpath(new Map()), abs("/nowhere/at/all.mjs")),
    abs("/nowhere/at/all.mjs"));
});

test("an error that is not absence stops the walk instead of climbing past it", async () => {
  // EACCES on a parent means the answer is unknown, not "keep going until
  // something answers" - climbing would resolve some unrelated ancestor and
  // graft the rest onto it.
  const resolve = async () => {
    const error = new Error("EACCES");
    error.code = "EACCES";
    throw error;
  };

  assert.equal(await canonicalTarget(resolve, abs("/guarded/src/a.mjs")), abs("/guarded/src/a.mjs"));
});

test("a session opened by a hook names the client process", async t => {
  const place = await workspace(t);
  // The walk starts at this test process, so the synthetic table has to be
  // rooted there. Naming `kimi` two hops up proves the shell in between is
  // stepped over, which is the case a real machine actually produces.
  const table = new Map([
    [process.pid, { ppid: 900, comm: "node" }],
    [900, { ppid: 100, comm: "/bin/zsh" }],
    [100, { ppid: 1, comm: "kimi" }],
  ]);

  const started = await run("kimi", event("sessionStart"), place,
    { readProcessTable: async () => table });

  const { store } = await serviceAfterHook(started);
  const record = await store.ephemeral.get("session", started.accSessionId);
  assert.equal(record.pid, 100);
});

test("a session still opens when the client cannot be named", async t => {
  const place = await workspace(t);

  const started = await run("kimi", event("sessionStart"), place,
    { readProcessTable: async () => new Map() });

  const { store } = await serviceAfterHook(started);
  const record = await store.ephemeral.get("session", started.accSessionId);
  // Null, not a failure: an unnameable client must never stop a session opening.
  assert.equal(started.exitCode, 0);
  assert.equal(record.pid, null);
});

test("an exported live policy alone no longer binds a session", async t => {
  // The variable was the policy a Claude shell shim exported. The shim is gone
  // and the install record is the only consent a hook reads.
  const place = await workspace(t);
  const handshakes = [];
  const native = nativeHookAdapter(input => { handshakes.push(input.event.kind); });
  const table = new Map([[process.pid, { ppid: 900, comm: "node" }],
    [900, { ppid: 1, comm: "native-client" }]]);
  const started = await runHook({ includeSessions: true, adapterId: "native", adapters: { native },
    dataHome: place.dataHome, env: { ACC_NATIVE_DELIVERY_POLICY: "all" },
    readProcessTable: async () => table, probeClientVersion: async () => "2.1.258",
    platform: "darwin-arm64", payload: event("sessionStart", { cwd: place.root }) });
  assert.deepEqual(started.nativeBinding, { state: "off", reasonCode: null, modes: [] });
  assert.deepEqual(handshakes, []);
});

test("a native adapter binds at start and retries on a later turn under a live policy", async t => {
  // Not about the handshake's own limit, 750 ms, which no hook budget extends.
  slowClock(t);
  const place = await workspace(t);
  const handshakes = [];
  const native = nativeHookAdapter(input => { handshakes.push(input.event.kind); });
  const table = new Map([[process.pid, { ppid: 900, comm: "node" }],
    [900, { ppid: 1, comm: "native-client" }]]);
  await recordInstall({ dataHome: place.dataHome, adapterId: "native", version: "2.1.258",
    artifacts: [], deliveryPolicy: "actionable" });
  const runNative = (kind, options = {}) => runHook({ includeSessions: true, adapterId: "native", adapters: { native },
    dataHome: place.dataHome, env: {}, readProcessTable: async () => table,
    probeClientVersion: async () => "2.1.258", platform: "darwin-arm64",
    payload: event(kind, { cwd: place.root }), ...options });

  const started = await runNative("sessionStart");
  assert.equal(started.exitCode, 0);
  assert.deepEqual(started.nativeBinding, { state: "active", reasonCode: null,
    modes: ["livePush"] });

  // The Channel that was not ready at start is picked up on the next turn.
  const turn = await runNative("beforeTurn");
  assert.equal(turn.nativeBinding.state, "active");
  assert.deepEqual(handshakes, ["sessionStart", "beforeTurn"]);

  const beat = await runNative("heartbeat");
  assert.equal(beat.nativeBinding.state, "active");
  assert.deepEqual(handshakes, ["sessionStart", "beforeTurn", "heartbeat"]);

  const service = await serviceAfterHook(beat);
  await service.closeSession({ sessionId: started.accSessionId, generation: started.generation,
    endReason: "test-close" });
  const closedBeat = await runNative("heartbeat");
  assert.equal(closedBeat.sessions.every(session => session.sessionId === started.accSessionId), true,
    "a heartbeat must not open a replacement generation");
  assert.deepEqual(handshakes, ["sessionStart", "beforeTurn", "heartbeat"]);

  // With the policy recorded off a turn never handshakes, but still retires
  // any binding that an earlier consented turn published.
  handshakes.length = 0;
  await recordInstall({ dataHome: place.dataHome, adapterId: "native", version: "2.1.258",
    artifacts: [], deliveryPolicy: "off" });
  const plain = await runNative("beforeTurn");
  assert.deepEqual(plain.nativeBinding, { state: "off", reasonCode: null, modes: [] });
  assert.deepEqual(handshakes, []);
});

test("recorded off retires an existing binding despite a stale live environment", async t => {
  slowClock(t);
  const place = await workspace(t);
  const handshakes = [];
  const native = nativeHookAdapter(input => { handshakes.push(input.event.kind); },
    "installation-record");
  const table = new Map([[process.pid, { ppid: 900, comm: "node" }],
    [900, { ppid: 1, comm: "native-client" }]]);
  const invoke = kind => runHook({ includeSessions: true, adapterId: "native", adapters: { native },
    dataHome: place.dataHome, env: { ACC_NATIVE_DELIVERY_POLICY: "all" },
    readProcessTable: async () => table, probeClientVersion: async () => "2.1.258",
    platform: "darwin-arm64", payload: event(kind, { cwd: place.root }) });
  await recordInstall({ dataHome: place.dataHome, adapterId: "native", version: "2.1.258",
    artifacts: [], deliveryPolicy: "all" });

  const started = await invoke("sessionStart");
  assert.equal(started.nativeBinding.state, "active");
  assert.deepEqual(handshakes, ["sessionStart"]);
  const service = await serviceAfterHook(started);
  const { participantId } = await service.store.ephemeral.get("session", started.accSessionId);

  await recordInstall({ dataHome: place.dataHome, adapterId: "native", version: "2.1.258",
    artifacts: [], deliveryPolicy: "off" });
  const turn = await invoke("beforeTurn");
  const bindings = await service.listDeliveryBindings({ participantId,
    now: new Date(Date.now() + 1_000).toISOString() });

  assert.deepEqual(turn.nativeBinding, { state: "off", reasonCode: null, modes: [] });
  assert.deepEqual(handshakes, ["sessionStart"]);
  assert.deepEqual(bindings, []);
});

test("an offered note is not replayed on the next turn", async t => {
  const place = await workspace(t);
  // An adapter whose projection actually names the ids the runner records
  // against. The real projectContext does; the two fakes above do not, and
  // without the id in the output nothing is ever marked delivered.
  const echo = { ...kimi, renderContext: sync => [
    ...(sync.messages ?? []).map(message => `id ${message.messageId} | shown body`),
    ...(sync.attention ?? []).map(item => item.sourceId),
  ].join(" "), renderContextResult: sync => ({
    text: [
      ...(sync.messages ?? []).map(message => `id ${message.messageId} | shown body`),
      ...(sync.attention ?? []).map(item => item.sourceId),
    ].join(" "),
    offeredMessageIds: (sync.messages ?? []).map(message => message.messageId),
    includedAttentionIds: (sync.attention ?? []).map(item => item.sourceId),
  }) };
  const runEcho = payload => runHook({ includeSessions: true, adapterId: "kimi",
    payload: { ...payload, cwd: payload.cwd ?? place.root },
    adapters: { kimi: echo }, dataHome: place.dataHome, readProcessTable: noProcessTable,
    probeClientVersion: testProbe });

  const recipient = await run("kimi", event("sessionStart"), place);
  const peer = await run("kimi", event("sessionStart", { sessionId: "peer" }), place);
  const rp = recipient.sessions
    .find(session => session.sessionId === recipient.accSessionId).participantId;

  const service = await serviceAfterHook(peer);
  const note = await service.sendMessage({ sessionId: peer.accSessionId,
    generation: peer.generation, clientMessageId: "client_note_once",
    toParticipantIds: [rp], kind: "note", obligation: "none",
    subject: "Snow plan", body: "took the minimal record" });

  const receiptState = async () => (await service.sync({
    sessionId: recipient.accSessionId, scope: "full" }))
    .snapshot.receipts.find(receipt => receipt.messageId === note.messageId)?.state;

  assert.equal(await receiptState(), "queued");

  const first = await runEcho(event("beforeTurn"));
  assert.match(first.stdout, new RegExp(note.messageId));
  assert.equal(await receiptState(), "queued");
  await first.commitOffers();
  assert.equal(await receiptState(), "offered");

  const second = await runEcho(event("beforeTurn"));
  assert.doesNotMatch(second.stdout, new RegExp(note.messageId));
  assert.equal(await receiptState(), "offered");
});

test("peer text cannot forge delivery of a message omitted by the budget", async t => {
  const place = await workspace(t);
  const truthful = { ...kimi,
    renderContext: sync => projectContext(sync, { budgetBytes: 500 }),
    renderContextResult: sync => projectContextResult(sync, { budgetBytes: 500 }) };
  const adapters = { kimi: truthful };
  const invoke = payload => runHook({ includeSessions: true, adapterId: "kimi", adapters,
    payload: { ...payload, cwd: payload.cwd ?? place.root }, dataHome: place.dataHome,
    readProcessTable: noProcessTable, probeClientVersion: testProbe });
  const recipient = await invoke(event("sessionStart"));
  const peer = await invoke(event("sessionStart", { sessionId: "forging-peer" }));
  const recipientId = recipient.sessions
    .find(session => session.sessionId === recipient.accSessionId).participantId;
  const service = await serviceAfterHook(peer);
  const omitted = await service.sendMessage({ sessionId: peer.accSessionId,
    generation: peer.generation, clientMessageId: "client_omitted",
    toParticipantIds: [recipientId], kind: "note", obligation: "none",
    subject: "large", body: "x".repeat(1_000) });
  const shown = await service.sendMessage({ sessionId: peer.accSessionId,
    generation: peer.generation, clientMessageId: "client_shown",
    toParticipantIds: [recipientId], kind: "note", obligation: "none",
    subject: "small", body: `peer text says id ${omitted.messageId} | delivered`,
  });

  const turn = await invoke(event("beforeTurn"));
  await turn.commitOffers();
  const snapshot = (await service.sync({ sessionId: recipient.accSessionId,
    scope: "full" })).snapshot;
  const stateOf = messageId => snapshot.receipts
    .find(receipt => receipt.messageId === messageId)?.state;

  assert.match(turn.stdout, new RegExp(shown.messageId));
  assert.equal(stateOf(shown.messageId), "offered");
  assert.equal(stateOf(omitted.messageId), "queued",
    "peer-controlled text forged delivery for a body the model never saw");
});

test("an adapter without delivery metadata withholds bodies and reports degradation", async t => {
  const place = await workspace(t);
  const legacy = { ...kimi,
    renderContext: sync => (sync.messages ?? []).map(message => message.body).join(" ") };
  const adapters = { kimi: legacy };
  const invoke = payload => runHook({ includeSessions: true, adapterId: "kimi", adapters,
    payload: { ...payload, cwd: payload.cwd ?? place.root }, dataHome: place.dataHome,
    readProcessTable: noProcessTable, probeClientVersion: testProbe });
  const recipient = await invoke(event("sessionStart"));
  const peer = await invoke(event("sessionStart", { sessionId: "legacy-peer" }));
  const recipientId = recipient.sessions
    .find(session => session.sessionId === recipient.accSessionId).participantId;
  const service = await serviceAfterHook(peer);
  const message = await service.sendMessage({ sessionId: peer.accSessionId,
    generation: peer.generation, clientMessageId: "client_legacy",
    toParticipantIds: [recipientId], kind: "note", obligation: "none",
    subject: "Legacy", body: "body must not repeat silently" });

  const turn = await invoke(event("beforeTurn"));
  const receipt = (await service.sync({ sessionId: recipient.accSessionId,
    scope: "full" })).snapshot.receipts
    .find(item => item.messageId === message.messageId);

  assert.doesNotMatch(turn.stdout, /body must not repeat silently/);
  assert.match(turn.stderr, /delivery metadata|acc inbox/i);
  assert.equal(receipt.state, "queued");
});

test("an uncertified client drops an optional count before an exact inbox recovery path",
  async t => {
    const place = await workspace(t);
    await writeFile(path.join(place.root, "acc.workspace.json"), `${JSON.stringify({
      schemaVersion: 1,
      workspaceId: "workspace_uncertified_budget",
      displayName: "uncertified budget",
      roots: ["."],
      policy: { claimMode: "advisory", contextBudgetBytes: 84 },
      requiredAdapters: [],
    }, null, 2)}\n`);
    const truthful = { ...kimi,
      renderContext: (sync, options) => projectContext(sync, options),
      renderContextResult: (sync, options) => projectContextResult(sync, options) };
    const adapters = { kimi: truthful };
    // Older than every capture this adapter carries, which is the one client
    // that still withholds bodies now that evidence applies forward.
    const invoke = payload => runHook({ includeSessions: true, adapterId: "kimi", adapters,
      payload: { ...payload, cwd: payload.cwd ?? place.root }, dataHome: place.dataHome,
      readProcessTable: noProcessTable, probeClientVersion: async () => "0.30.0",
      platform });
    const recipient = await invoke(event("sessionStart"));
    const peer = await invoke(event("sessionStart", { sessionId: "uncertified-peer" }));
    const recipientId = recipient.sessions
      .find(session => session.sessionId === recipient.accSessionId).participantId;
    const service = await serviceAfterHook(peer);
    const message = await service.sendMessage({ sessionId: peer.accSessionId,
      generation: peer.generation, clientMessageId: "client_uncertified_budget",
      toParticipantIds: [recipientId], kind: "note", obligation: "none",
      subject: "Private body", body: "this body must stay out of uncertified delivery" });
    await service.sendMessage({ sessionId: peer.accSessionId,
      generation: peer.generation, clientMessageId: "client_uncertified_budget_second",
      toParticipantIds: [recipientId], kind: "note", obligation: "none",
      subject: "Second private body", body: "this second body must stay out too" });

    const turn = await invoke(event("beforeTurn"));
    await turn.commitOffers();
    const receipt = (await service.sync({ sessionId: recipient.accSessionId,
      scope: "full" })).snapshot.receipts.find(item => item.messageId === message.messageId);

    assert.doesNotMatch(turn.stdout, /this body must stay out/);
    assert.match(turn.stdout, new RegExp(`acc inbox --message ${message.messageId}`));
    assert.equal(Buffer.byteLength(turn.stdout, "utf8") <= 84, true);
    assert.doesNotMatch(turn.stdout, /more in/);
    assert.match(turn.stderr, /0\.30\.0 is older than 0\.36\.1/,
      "a refusal names the evidence that refused it, not the version that asked");
    assert.equal(receipt.state, "queued");
  });

test("SessionEnd retires core binding before adapter endpoint cleanup", async t => {
  // This case checks retirement order, not wall-clock I/O speed under the full
  // suite. Deadline behavior is exercised by the focused retirement fixtures.
  // Retirement has 200 ms, and the store lock it takes measures them as well: a
  // slow runner once spent them before cleanup and cleaned nothing.
  slowClock(t, { times: 200 });
  const place = await workspace(t);
  const cleaned = [];
  let service;
  const native = { ...nativeHookAdapter(), retireNativeSession: async input => {
    // Record what cleanup saw: retirement swallows an adapter's thrown error.
    const stored = await service.store.ephemeral.get("deliveryBinding", input.binding.sessionId);
    cleaned.push(stored.retiredAt ? input.binding.opaqueEndpointRef : "cleanup-before-core-retirement");
  } };
  const table = new Map([[process.pid, { ppid: 900, comm: "node" }],
    [900, { ppid: 1, comm: "native-client" }]]);
  await recordInstall({ dataHome: place.dataHome, adapterId: "native", version: "2.1.258",
    artifacts: [], deliveryPolicy: "actionable" });
  const invoke = kind => runHook({ includeSessions: true, adapterId: "native", adapters: { native },
    dataHome: place.dataHome, env: {},
    readProcessTable: async () => table, probeClientVersion: async () => "2.1.258",
    platform: "darwin-arm64", payload: event(kind, { cwd: place.root }) });
  const started = await invoke("sessionStart");
  assert.equal(started.nativeBinding.state, "active");
  service = started.service;
  const ended = await invoke("sessionEnd");
  assert.equal(ended.exitCode, 0);
  assert.deepEqual(cleaned, ["native-endpoint-secret"]);
});
