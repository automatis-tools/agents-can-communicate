import { retireNativeBinding } from "./native-retirement.mjs";
import { createHash, randomBytes } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { capabilityEvidence, CLI_READS, clearNativeAttempt, clearSessionBinding, effectiveCapabilities,
  listSessionBindings, loadSessionBinding, normalizedEvent, storeSessionBinding }
  from "@agents-can-communicate/adapter-sdk";
import { createCoordinationService } from "@agents-can-communicate/core";
import { loadOwnership, readInstalledLivePolicyState }
  from "@agents-can-communicate/installer/hook-support";
import { AccError, createId } from "@agents-can-communicate/protocol";
import { openFilesystemStore } from "@agents-can-communicate/storage-filesystem";
import { clearPin, createGitProbe, enterLandingPeriod, isLandingOn, resolveHookWorkspace, platformDataHome,
  runtimePaths, writePin as writeRuntimePin }
  from "@agents-can-communicate/cli/hook-support";

import { isClientProcess, resolveClient } from "./client-pid.mjs";
import { ownExecutable, probeClientVersion as defaultProbeClientVersion, probeExecutableVersion }
  from "./client-version.mjs";
import { bindNative, callRelease, nativeActivationHintFor, nativeDiagnosticDeadline }
  from "./native-attempt.mjs";
import { landTurn, noteHinted, noteToolCall, noteTurnStart, readState } from "./landing.mjs";
import { landingHint } from "./landing-hint.mjs";
import { readProcessTable as defaultReadProcessTable } from "./process-table.mjs";
import { isNativeOwnerRetired, retiredNativeOwners, retireNativeOwner, withSessionLifecycle } from "./session-lifecycle.mjs";
import { appendStartOwner, appendToolOwner, assertOwnerQuotable, ownerHeader, ownerOnlyOutcome }
  from "./owner-context.mjs";

// Kept cohesive above 300 lines because every handler shares one fail-open
// hook boundary, binding lifecycle, and client-specific outcome contract.
// Splitting handlers would duplicate that safety boundary and make delivery or
// guard failures behave differently by event kind.

// A hook runs in front of the user's turn, so it gets a hard ceiling. Better to
// let a call through than to make someone's session sit waiting on us.
const DEFAULT_BUDGET_MS = 5_000;
// Failures the hook output explains with advice of its own; any other error
// text stays out of what the client shows.
const KNOWN_FAILURES = new Set(["workspace_contains_runtime", "workspace_path_unquotable", "store_migration_required"]);
// Windows reads the table through WMI in Script Host, 145 ms on a
// windows-latest runner, and through PowerShell where Script Host is off, whose
// first start on a machine took 3.8 s. It gets more of the budget there, and
// leaves the rest for the write that follows.
const WINDOWS = process.platform === "win32";
const PROCESS_TABLE_MS = WINDOWS ? 3_000 : 1_000;
const TABLE_RESERVE_MS = WINDOWS ? 500 : 0;

// How this adapter's client is recognised in a process table.
const clientOf = adapter => ({ command: adapter.client?.command ?? null,
  clientPackage: adapter.client?.package, identify: adapter.identifyClientProcess });

// One bounded table read for a hook, which ends at the client it is looking for.
function readClientTable(readProcessTable, adapter, deadline) {
  return Promise.resolve(readProcessTable({
    timeoutMs: Math.max(1, Math.min(PROCESS_TABLE_MS, deadline - Date.now() - TABLE_RESERVE_MS)),
    until: entry => isClientProcess(entry, clientOf(adapter)) }));
}

function assertHookBudget(deadline, message = "hook deadline expired") {
  if (Date.now() >= deadline) throw new Error(message);
}

const byteLength = value => Buffer.byteLength(value, "utf8");

function compactInboxRecovery(messages, reads) {
  const first = messages[0].messageId;
  const rest = messages.length > 1 ? ` (+${messages.length - 1} more in ${reads.inbox})` : "";
  return `ACC: read pending peer message: ${reads.message(first)}${rest}`;
}

function fitDegradation(projection, visibleDegradation, messages, budgetBytes, reads) {
  const full = [projection, visibleDegradation].filter(Boolean).join("\n");
  if (byteLength(full) <= budgetBytes) return full;
  const recovery = compactInboxRecovery(messages, reads);
  const exactRecovery = compactInboxRecovery(messages.slice(0, 1), reads);
  const withRecovery = [projection, recovery].filter(Boolean).join("\n");
  if (byteLength(withRecovery) <= budgetBytes) return withRecovery;
  const withExactRecovery = [projection, exactRecovery].filter(Boolean).join("\n");
  if (byteLength(withExactRecovery) <= budgetBytes) return withExactRecovery;
  if (byteLength(recovery) <= budgetBytes) return recovery;
  if (byteLength(exactRecovery) <= budgetBytes) return exactRecovery;
  return projection;
}

// Declared by this process on the session it opens, so peers can tell an idle
// session from a dead one. Only one of the four clients fires a heartbeat event,
// so the rest refresh here: on every turn, and during a long one whenever the
// last sign of life is older than half the cadence.
//
// Until they did, a session went stale three minutes after it started and stayed
// stale however hard it was working. Every roster showed every peer as stale, so
// the word stopped meaning anything - and a requester was told "nobody is
// working on it" about work a peer had accepted and was doing.
const CADENCE_MS = 60_000;
const REFRESH_AFTER_MS = CADENCE_MS / 2;

/**
 * Whether the write guard should spend a write saying this session is alive.
 *
 * A value that is not a timestamp means nothing is known about its last sign of
 * life, so it gets one. Said outright rather than left to `Date.parse`: the
 * previous form leaned on `Date.parse(0)` coercing to the string "0" and landing
 * in the year 2000, which gives the right answer and reads like an accident,
 * because it is one.
 */
export function needsRefresh(heartbeatAt, now) {
  const last = Date.parse(heartbeatAt ?? "");
  return !Number.isFinite(last) || now - last > REFRESH_AFTER_MS;
}

const defaultRuntime = () => ({
  clock: { now: () => new Date().toISOString() },
  ids: { next: kind => createId(kind, randomBytes) },
  // Injected rather than imported at the call site so a test can drive the
  // resolution without needing a real symlink on the filesystem it runs on.
  realpath,
});

/**
 * Map an absolute path to the resource identifier claims are written against.
 *
 * Returns null when the path is not inside the workspace. Relativising it
 * anyway is the tempting bug: `/etc/src/a.mjs` would become `src/a.mjs` and be
 * blocked by a claim on this workspace's `src/**`, which never covered it.
 */
export function resourceFor(root, target) {
  const absolute = path.isAbsolute(target) ? target : path.resolve(root, target);
  const relative = path.relative(root, absolute);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return `file:${relative.split(path.sep).join("/")}`;
}

/**
 * The same path, spelled the way the workspace root is spelled.
 *
 * Discovery resolves its root through `realpath`, so the descriptor is always
 * canonical. A hook payload is not: it carries whatever the client had, and a
 * client's cwd is whatever the human typed. When the two differ only by a
 * symlinked ancestor - `/tmp` and `/var` on macOS, a symlinked checkout
 * anywhere - `resourceFor` relativised to `../..`, the target list emptied, and
 * every write was allowed while `acc status` still said `protection guarded`.
 *
 * The leaf usually does not exist yet, because the tool call being guarded is
 * what would create it. So the deepest existing ancestor is resolved and the
 * remainder appended, which is also what keeps this from following a symlink
 * the write itself would replace.
 *
 * A relative target is resolved against `base` - the session's own cwd, as the
 * payload states it - and never against this process's. A hook is a child whose
 * working directory belongs to the client, and Codex's `apply_patch` names its
 * files relative to the session. Resolving those against wherever the hook
 * happened to start sent them outside the workspace, `resourceFor` returned
 * null, and every write was allowed while `acc status` said `protection
 * guarded`. It only ever worked because a client usually starts hooks in the
 * project directory - and "usually" is what made it invisible.
 */
export async function canonicalTarget(realpath, target, base = process.cwd()) {
  let current = path.resolve(base, target);
  const trailing = [];
  for (;;) {
    try {
      return path.join(await realpath(current), ...trailing);
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") return path.resolve(base, target);
      const parent = path.dirname(current);
      // Reached the filesystem root without finding anything that exists. The
      // unresolved path is the best answer available, and `resourceFor` will
      // reject it if it is outside the workspace.
      if (parent === current) return path.resolve(base, target);
      trailing.unshift(path.basename(current));
      current = parent;
    }
  }
}

// Same rule as the core's claim overlap, applied to a concrete path: a claim on
// `file:src/**` covers `file:src/a.mjs`, and `file:srcx/a.mjs` is not inside it.
export const covers = (resource, target) => {
  if (resource === target) return true;
  if (!resource.endsWith("/**")) return false;
  const prefix = resource.slice(0, -3);
  return target === prefix || target.startsWith(`${prefix}/`);
};

// A participant is one running agent, not one brand of client. Two Codex
// sessions are two agents even in the same directory, so identity cannot be
// derived from where they run - deriving it from the branch made two agents in
// one checkout indistinguishable again.
//
// The default distinguishes them by the client's own session, which is stable
// for as long as that agent is running and changes when it restarts. An agent
// meant to be addressable across restarts is named by whoever launches it:
//
//   ACC_PARTICIPANT=backend-codex codex
//
// Work is addressed to a participant, so a pinned name is what makes a request
// survive the recipient closing its terminal.
const PORTABLE = /[^A-Za-z0-9._-]+/g;

export function participantFor(adapterId, harnessSessionId, env = {}) {
  const declared = env.ACC_PARTICIPANT;
  if (typeof declared === "string" && declared.trim() !== "") {
    return declared.trim().replace(PORTABLE, "-").slice(0, 60);
  }
  const suffix = createHash("sha256").update(String(harnessSessionId))
    .digest("base64url").slice(0, 6);
  return `${adapterId}-${suffix}`;
}

// The runtime generation this module ships as part of, found by walking up
// from its own file for the nearest ancestor manifest that declares a store
// contract. A workspace package's own manifest (this one's included) carries a
// `version` but never `accStoreVersion` - only the generation's root manifest
// does - so this cannot stop at the first `package.json` the way a version
// lookup could. Answers null facts rather than throwing: a binding published
// without a readable contract is exactly today's unknown-hold behaviour.
//
// `version` rides along from the same manifest read, for a pin (below) to name
// the generation it names by, distinct from `storeVersion`'s contract number.
async function runtimeFacts(fromUrl) {
  let directory = path.dirname(fileURLToPath(fromUrl));
  for (;;) {
    const manifest = await readFile(path.join(directory, "package.json"), "utf8")
      .then(JSON.parse).catch(() => null);
    if (Number.isSafeInteger(manifest?.accStoreVersion)) {
      return { storeVersion: manifest.accStoreVersion, runtimeRoot: directory,
        version: typeof manifest.version === "string" ? manifest.version : null };
    }
    const parent = path.dirname(directory);
    if (parent === directory) return { storeVersion: null, runtimeRoot: null, version: null };
    directory = parent;
  }
}

// Where a pin lives: the managed runtime's own root, sibling of `generations`
// and `leases`, never this workspace's store. The hook entry point that will
// read a pin (a later task) has not resolved a workspace yet when it needs to
// - it only has the data home - so a pin keyed under `paths.root` would be
// unreachable from there.
const managerRootFor = dataHome => path.join(dataHome, "acc", "runtime");

async function openContext({ event, adapterId, dataHome, runtime, env, deadline }) {
  assertHookBudget(deadline);
  const resolvedDataHome = dataHome ?? platformDataHome({ env: env ?? {} });
  const { descriptor, workspaceCwd, workspaceRef } = await resolveHookWorkspace({ adapterId, event,
    dataHome: resolvedDataHome, env: env ?? {}, clock: runtime.clock, deadlineAt: deadline,
    gitProbe: createGitProbe({ deadlineAt: deadline }) });
  assertHookBudget(deadline);
  const paths = runtimePaths({
    dataHome: resolvedDataHome,
    workspaceId: descriptor.id,
    workspaceRoots: descriptor.roots,
  });
  const store = await openFilesystemStore({ root: paths.root, clock: runtime.clock,
    ids: runtime.ids, workspaceId: descriptor.id, deadlineAt: deadline });
  return { descriptor, paths, workspaceCwd, workspaceRef,
    dataHome: resolvedDataHome, env: env ?? {}, realpath: runtime.realpath ?? realpath,
    service: createCoordinationService({ store, clock: runtime.clock, ids: runtime.ids }) };
}

// What this turn is shown and which complete groups it may commit as
// offered. Runs after the heartbeat and the bounded native retry.
// `render` is how the projected text reaches this client: before a turn it is
// the adapter's context envelope, at the end of one it is a continuation.
async function projectTurn({ binding, context, adapter, adapterId, render = null,
  activationHint = null, activationNotice = null, landingHint: landingLine = null, repeats = true }) {
  // One read of the store serves the whole projection. Sync and next-turn
  // delivery each read every message and receipt the workspace held, twice a
  // prompt, and nothing is written between the two (#298).
  const snapshot = await context.service.store.snapshot(context.descriptor.id);
  const sync = await context.service.sync({ sessionId: binding.accSessionId,
    cursor: null, scope: "delta", snapshot });

  // Sync already carries the roster. Calling collectStatus here used to read
  // the entire materialised store a second time on every prompt merely to
  // rediscover this session's participant id.
  const mine = sync.roster
    .find(participant => participant.sessionId === binding.accSessionId);

  // What peers have said to this participant and no model has been shown yet.
  // Without this the projector's peer block never runs in production: an
  // agent sees only the obligation attention line, not the durable body that
  // may be offered after the stdout transport succeeds.
  // Decided before selection: a repeat is taken out of the reminder lists, so
  // asking for one this turn cannot show is how a message would go quiet.
  // The ceiling a team agreed on in `acc.workspace.json`, or the default when
  // there is no config. Validated by the protocol and, until now, never read:
  // the projector was always called with its own default.
  const effective = effectiveCapabilities(adapter, binding);
  const reads = adapter.contextReads ?? CLI_READS;
  const hasStructuredRenderer = typeof adapter.renderContextResult === "function";
  const canOfferNextTurn = effective.delivery.nextTurn === true && hasStructuredRenderer;
  const delivery = await context.service.nextTurnDelivery({
    workspaceId: context.descriptor.id,
    participantId: mine?.participantId,
    exceptSessionId: binding.accSessionId,
    repeats: repeats && canOfferNextTurn, snapshot });
  // New bodies first, so a repeat is what the byte budget drops.
  const messages = [...delivery.queuedMessages, ...delivery.repeatMessages];
  const repeating = new Set(delivery.repeatMessages.map(message => message.messageId));

  // Only this hook's payload selected the binding. Supply its own pair as
  // trusted context, outside peer bodies, rather than exporting inheritable
  // credentials or teaching the CLI to guess from a public roster.
  const totalBudget = context.descriptor.policy?.contextBudgetBytes ?? 6_000;
  // An adapter's one-line ask rides with the owner line, which every projected
  // turn carries - and only when both fit in half the budget, so peer bodies
  // always keep the rest.
  // A client whose tools already act as this exact session needs no arguments.
  const header = adapter.ownerArguments === false ? ""
    : ownerHeader(binding, context.workspaceCwd, context.workspaceRef);
  const hintFits = activationHint !== null
    && byteLength(header) + 1 + byteLength(activationHint) <= totalBudget / 2;
  const asked = hintFits ? `${header}\n${activationHint}` : header;
  const landingFits = landingLine !== null && header !== ""
    && byteLength(asked) + 1 + byteLength(landingLine) <= totalBudget / 2;
  const owner = landingFits ? `${asked}\n${landingLine}` : asked;
  const ownerOnly = () => owner === "" ? { stdout: "" } : ownerOnlyOutcome(inject, owner, totalBudget);
  const withHint = (outcome, attached) => ({ ...outcome,
    activationHintIncluded: attached === true && outcome.stdout !== "",
    landingHintIncluded: landingFits && outcome.stdout?.includes("ACC landing:") });
  // The ask's line for the user travels with its line for the model, or not
  // at all: the adapter shows it where the client shows a hook's message.
  const notice = hintFits && activationNotice !== null ? { userMessage: activationNotice } : null;
  const inject = text => notice === null ? adapter.injectOutcome?.(text)
    : adapter.injectOutcome?.(text, notice);
  const renderText = render ?? inject;
  // A peer can join after this prompt has begun. The current turn must already
  // have its own arguments when it needs inbox/reply, without reattaching or
  // waiting for another user prompt. Solo emits identity, not a peer notice.
  if (sync.solo && messages.length === 0) {
    return withHint(ownerOnly(), hintFits);
  }

  const projectionInput = { ...sync, messages: canOfferNextTurn ? messages : [],
    liveOfferedMessageIds: delivery.liveOfferedMessageIds,
    reminderMessageIds: delivery.reminderMessageIds,
    roomMessageIds: delivery.roomMessageIds,
    repeatOffers: delivery.repeatOffers,
    currentParticipantId: mine?.participantId };
  // Credentials alone cannot replace the command that reaches a queued body.
  // If both cannot fit, preserve recovery and explain the missing owner pair.
  const minimumBodyBytes = messages.length === 0 ? 1
    : byteLength(compactInboxRecovery(messages.slice(0, 1), reads));
  const ownerBytes = owner === "" ? 0 : byteLength(owner) + 1;
  const ownerFits = ownerBytes + minimumBodyBytes <= totalBudget;
  const ownerWarning = ownerFits ? null
    : "acc: context budget cannot fit owner arguments with coordination context; increase contextBudgetBytes";
  const projectionOptions = {
    budgetBytes: ownerFits ? totalBudget - ownerBytes : totalBudget };
  // Delivery is state, not text parsing. Peer-controlled bodies can imitate
  // another message's visible header, so only projector metadata proves
  // which complete groups survived the byte budget. A custom adapter without
  // metadata may still inject text, but cannot advance a receipt from it.
  const projection = !hasStructuredRenderer
    ? { text: await adapter.renderContext?.(projectionInput, projectionOptions) ?? "",
      offeredMessageIds: [], includedAttentionIds: [] }
    : await adapter.renderContextResult(projectionInput, projectionOptions);
  // Name the evidence that refused, never the version that asked. "not
  // certified" told the person their own client was at fault for existing;
  // these two say what acc knows and what would change it.
  const evidence = capabilityEvidence(adapter, binding, "delivery.nextTurn");
  const refusal = {
    "older-than-evidence": () => `client ${binding.clientVersion} is older than `
      + `${evidence.version}, the first version acc verified for nextTurn`,
    "recorded-failure": () => `acc recorded that nextTurn stopped working in ${evidence.version}`,
  }[evidence.reason] ?? (() => "this client has no nextTurn evidence");
  const reason = !effective.delivery.nextTurn
    ? refusal()
    : !hasStructuredRenderer ? "this adapter lacks structured delivery metadata" : null;
  const degradation = reason !== null && messages.length > 0
    ? `acc: ${messages.length} pending message(s) withheld because ${reason}; read `
      + `${messages[0].messageId} with ${reads.message(messages[0].messageId).replaceAll("`", "")}` : null;
  const visibleDegradation = degradation === null ? "" : `ACC: ${degradation.slice(5)}`;
  const budgetBytes = projectionOptions.budgetBytes ?? 6_000;
  const body = degradation === null ? projection.text
    : fitDegradation(projection.text, visibleDegradation, messages, budgetBytes, reads);
  // Own claims make sync non-solo but produce no peer context. They cannot
  // remove this turn's identity or consume a nonexistent body separator.
  if (body === "" && messages.length === 0) {
    return withHint(ownerOnly(), hintFits);
  }
  const projected = body === "" ? "" : ownerFits && owner !== "" ? `${owner}\n${body}` : body;
  if (projected === "") {
    return withHint({ stdout: "", stderr: messages.length === 0 ? ""
      : [ownerWarning, degradation].filter(Boolean).join("\n") }, false);
  }

  // The renderer returns ids as metadata, never as text to parse. A peer body
  // can imitate every visible label, so only a complete group selected by the
  // projector is eligible for the post-write offer commit.
  const offered = new Set(canOfferNextTurn ? projection.offeredMessageIds ?? [] : []);
  const offerInputs = messages.filter(message => offered.has(message.messageId))
    .map(message => ({ messageId: message.messageId,
      recipientParticipantId: mine.participantId,
      targetSessionId: binding.accSessionId, targetGeneration: binding.generation,
      transport: "next-turn", adapterId,
      clientVersion: binding.clientVersion,
      ...(repeating.has(message.messageId) ? { repeat: true } : {}) }));
  // Same again: Kimi Code shows the model a hook's raw stdout, while Gemini
  // and Claude Code want an envelope and drop a bare string.
  // The entry point owns the transport boundary. This handler only prepares
  // offer inputs; recording them here would claim delivery before stdout's
  // callback proves that the bytes crossed.
  // A renderer that must not carry peer text - a continuation the client
  // promotes above ordinary data - builds its own words from these ids alone.
  const outcome = { stdout: "", ...renderText(projected,
    { messageIds: offerInputs.map(input => input.messageId) }) };
  const writableOffers = outcome.stdout === "" ? [] : offerInputs;
  // A message left for an ended session is told to each session once (#320).
  // Like an offer, the notice is remembered only after stdout carried it.
  const left = new Set((sync.attention ?? [])
    .filter(item => item.kind === "left_for_ended_session").map(item => item.sourceId));
  const noticed = outcome.stdout === "" ? []
    : (projection.includedAttentionIds ?? []).filter(id => left.has(id));
  const noticeInputs = noticed.length === 0 ? [] : [{ sessionId: binding.accSessionId,
    generation: binding.generation, workspaceId: context.descriptor.id, messageIds: noticed }];
  return withHint({ ...outcome,
    stderr: [outcome.stderr, ownerWarning, degradation].filter(Boolean).join("\n"),
    offerInputs: writableOffers, noticeInputs }, hintFits && ownerFits);
}

// The adapter may already have reserved an ask. That reservation is an ask
// only when this turn's stdout carries the line. A throw discards the turn,
// so the reservation goes with it.
async function projectActivation(input, offered) {
  try {
    const turn = await projectTurn({ ...input, activationHint: offered?.line ?? null,
      activationNotice: offered?.userMessage ?? null });
    const included = turn.activationHintIncluded === true;
    delete turn.activationHintIncluded;
    if (!offered) return turn;
    if (!included) await callRelease(offered.release);
    else if (typeof offered.release === "function") {
      const release = offered.release;
      turn.releaseActivationAsk = () => callRelease(release);
    }
    return turn;
  } catch (error) {
    await callRelease(offered?.release);
    throw error;
  }
}

const STABLE_OR_PRERELEASE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const isVersion = value => typeof value === "string" && STABLE_OR_PRERELEASE.test(value);

/**
 * Which of its products the adapter recognised the client as. A variant name
 * the adapter does not declare is ignored together with the version it came
 * with: that version counts on a line ACC has no evidence for.
 */
function declaredProduct(adapter, client) {
  const name = client?.certificationName;
  if (typeof name !== "string") return { clientName: undefined, version: client?.version };
  const primary = adapter.client?.certificationName ?? adapter.client?.command;
  if (name === primary) return { clientName: undefined, version: client.version };
  const declared = (adapter.client?.variants ?? []).some(variant => variant?.certificationName === name);
  return declared ? { clientName: name, version: client.version }
    : { clientName: undefined, version: undefined };
}

/**
 * The version the session's own client runs, or null to fall back to the PATH
 * probe: what its command line named, then the adapter's reading of the
 * running client (Claude Code's session registry), then the client's own
 * executable when `ps` names it by full path. Each step is bounded by the
 * hook's budget and fails open.
 */
async function runningClientVersion({ adapter, client, product, env, deadline }) {
  if (client === null || client === undefined) return null;
  if (isVersion(product.version)) return product.version;
  const remaining = cap => Math.max(1, Math.min(cap, deadline - Date.now() - TABLE_RESERVE_MS));
  if (typeof adapter.clientVersionOf === "function" && client.entry !== undefined) {
    let timer;
    const read = await Promise.race([
      Promise.resolve().then(() => adapter.clientVersionOf({ pid: client.pid, entry: client.entry, env }))
        .catch(() => null),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), remaining(500)); }),
    ]).finally(() => clearTimeout(timer));
    if (isVersion(read)) return read;
  }
  const file = ownExecutable(client.entry, adapter.client?.command);
  if (file === null) return null;
  return probeExecutableVersion(file, adapter.client?.versionArgs ?? ["--version"],
    { timeoutMs: remaining(1_000) });
}

// Whether the client process a binding names has exited. Signal 0 delivers
// nothing; EPERM means the process exists under another user.
function clientGone(binding) {
  const pid = binding?.clientPid;
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error?.code === "ESRCH";
  }
}

// Where a session's binding is kept. A session that its launch proves has a key
// of its own kind, and a client that proves nothing cannot name one.
const LAUNCHED = "native:";
function bindingKeyOf({ proven, adapterId, sessionId }) {
  if (proven) return `${LAUNCHED}${adapterId}:${sessionId}`;
  if (sessionId.startsWith(LAUNCHED)) throw new Error("this session id is reserved for a proven launch");
  return sessionId;
}

// The other sessions a person can still see at work here, with the directory each was opened in.
async function openBeside({ context, sessionId }) {
  const others = (await context.service.presentSessions({ workspaceId: context.descriptor.id }))
    .filter(item => item.sessionId !== sessionId);
  if (!others.some(item => item.closed)) return others;
  // `acc finish` closes the ACC session while its client still works on the same
  // turn; the binding stays until the client itself ends the conversation.
  const bound = new Set((await listSessionBindings({ runtimeDir: context.paths.root }))
    .map(item => item.accSessionId));
  return others.filter(item => !item.closed || bound.has(item.sessionId));
}

/** What a session is told about landing at the start of a turn; a failure tells nothing. */
async function hintFor({ context, event, binding, deadlineAt }) {
  try {
    const { root } = context.paths;
    if (event.permissionMode === "plan" || !await isLandingOn(root)) return null;
    return await landingHint({ entry: (await readState(root)).sessions[binding.accSessionId], cwd: event.cwd, deadlineAt });
  } catch { return null; }
}

async function forgetHint({ context, clock, binding, deadlineAt }) {
  const { root } = context.paths, sessionId = binding.accSessionId;
  if ((await readState(root)).sessions[sessionId]?.hinted) await noteHinted({ root, clock, deadlineAt, sessionId, hinted: false });
}

/**
 * The end of a turn in a workspace where landing is on: hold the
 * turn while this session still has to commit or merge (landing.mjs). A client
 * without `holdTurnOutcome` is never held; its commits still land for others.
 */
async function landAtTurnEnd({ binding, context, adapter, event, deadline }, period) {
  if (event.permissionMode === "plan") return {};
  const reason = await landTurn({ root: context.paths.root, clock: context.service.clock,
    deadlineAt: deadline, sessionId: binding.accSessionId, cwd: event.cwd, turnId: event.turnId, period,
    openSessions: () => openBeside({ context, sessionId: binding.accSessionId }),
    canHold: typeof adapter.holdTurnOutcome === "function" });
  return reason === null ? {} : adapter.holdTurnOutcome({ reason });
}

const HANDLERS = {
  // `knownClientPid` and `pins: false` are registration's (#167): it runs in
  // a peer's process, so the client's pid is handed over rather than found in
  // this process's ancestry, and it pins nothing because no hook code of any
  // generation runs for the session until its first real hook pins its own.
  async sessionStart({ event, context, adapter, adapterId, binding, paths,
    readProcessTable, probeClientVersion, platform, deadline, knownClientPid, pins = true,
    bindingKey = event.sessionId, clientInstance, prior,
    tableRead: started = null, mark = () => {}, clientRestarted = false }) {
    // Where this session's pin lives, resolved once and reused at every write
    // below. Beside `paths.root`, never inside it: see `managerRootFor`.
    const pinRoot = managerRootFor(context.dataHome);
    const writePin = pins === false ? async () => {} : writeRuntimePin;
    // A repeated start refreshes the client's version/platform. Remove the old
    // certified facts before any probe, PID lookup, resume, or open can fail;
    // keep only the generation identity needed for a successful resume.
    // Keep the native binding recoverable until the owner change commits in the store.
    if (binding !== null && clientInstance === undefined) {
      const facts = await runtimeFacts(import.meta.url);
      await storeSessionBinding({ runtimeDir: paths.root, deadlineAt: deadline, harnessSessionId: bindingKey,
        accSessionId: binding.accSessionId, generation: binding.generation, ...facts });
      // The pid this binding already knew keeps the refreshed pin reapable if
      // the lookup below cannot find the client.
      await writePin({ root: pinRoot, harnessSessionId: event.sessionId, runtimeRoot: facts.runtimeRoot,
        version: facts.version, storeVersion: facts.storeVersion, clientPid: binding.clientPid });
    }
    // Once per session, never per turn. A client that cannot be found yields
    // null, and the session is then judged by age alone - which is exactly the
    // behaviour every session had before this existed.
    const command = adapter.client?.command ?? null;
    const known = Number.isInteger(knownClientPid) && knownClientPid > 0;
    // Read while the client reports its version: neither needs the other, and
    // each can start a program. A session start began the read already, when
    // its event was known. Handled here so a probe that fails first leaves no
    // rejection unobserved.
    const tableRead = known || command === null ? null
      : started ?? readClientTable(readProcessTable, adapter, deadline);
    tableRead?.catch(() => {});
    // The binary on PATH answers in parallel, as the fallback: the version the
    // running client names for itself, when it names one, wins below.
    const pathVersion = probeClientVersion(adapter,
      { timeoutMs: Math.max(1, Math.min(1_000, deadline - Date.now())) });
    mark("reading the process table");
    const client = known ? { pid: knownClientPid } : command === null ? null
      : resolveClient({ table: await tableRead, from: process.pid, ...clientOf(adapter) });
    assertHookBudget(deadline);
    mark("probing the client version");
    const product = declaredProduct(adapter, client);
    const clientVersion = await runningClientVersion({ adapter, client, product, env: context.env,
      deadline }) ?? await pathVersion;
    assertHookBudget(deadline);
    const clientFacts = { clientVersion, platform,
      ...(product.clientName === undefined ? {} : { clientName: product.clientName }) };
    const capabilities = effectiveCapabilities(adapter, clientFacts);
    const pid = client?.pid ?? null;
    mark("opening the session");
    const clientPid = Number.isInteger(pid) && pid > 0 ? pid : undefined;
    const native = hookBinding => {
      mark("binding live delivery");
      return bindNative({ adapter, event, hookBinding, ...clientFacts, context, paths, deadline });
    };
    const metadata = {
      pid,
      ownerToken: clientInstance,
      enforcement: capabilities.guards?.beforeWrite === true ? "guarded" : "advisory",
      lifecycle: capabilities.lifecycle?.sessionEnd === true ? "managed" : "manual",
      heartbeatCadenceMs: CADENCE_MS,
      checkoutRoot: context.descriptor.git?.worktreeRoot ?? context.descriptor.roots[0],
      branch: context.descriptor.git?.branch ?? null,
    };
    if (event.kind === "beforeTurn" && binding !== null) {
      // A genuine prompt can resume after an ephemeral removal or a durable
      // close, or carry on a session whose client restarted or was found only
      // now. Recheck after probes: a CLI replacement can run outside the
      // native lifecycle lock. Never adopt that replacement's identity.
      // A session can also close between the turn's check and this one while
      // its client was down; that is the closed-session resumption below,
      // not a replacement.
      const previous = await context.service.locateSession(binding.accSessionId);
      const sameGeneration = previous?.record.generation === binding.generation;
      const expected = previous === null
        || sameGeneration && (previous.record.state === "closed"
          || clientRestarted && previous.record.state === "open");
      if (!expected) throw new Error("the completed hook owner changed during turn registration");
    }
    if (binding !== null) {
      const resumed = await context.service.resumeSession({
        sessionId: binding.accSessionId,
        generation: binding.generation,
        ...metadata,
      });
      if (resumed !== null) {
        const hookBinding = { accSessionId: resumed.sessionId, generation: resumed.generation,
          ...clientFacts, clientPid, clientInstance };
        const facts = await runtimeFacts(import.meta.url);
        await storeSessionBinding({ runtimeDir: paths.root, deadlineAt: deadline, harnessSessionId: bindingKey,
          ...hookBinding, ...facts });
        await writePin({ root: pinRoot, harnessSessionId: event.sessionId, runtimeRoot: facts.runtimeRoot,
          version: facts.version, storeVersion: facts.storeVersion, clientPid });
        return { accSessionId: resumed.sessionId, generation: resumed.generation,
          ...clientFacts, capabilities, nativeBinding: await native(hookBinding) };
      }
    }
    // Persist ownership before creating its session. If the hook dies after
    // creation, the next start resumes this exact pair. If creation never
    // happened (or it was closed), a retry allocates a NEW pair, never revives it.
    const opening = { sessionId: context.service.ids.next("session"),
      generation: context.service.ids.next("generation") };
    const openingFacts = await runtimeFacts(import.meta.url);
    await storeSessionBinding({ runtimeDir: paths.root, deadlineAt: deadline, harnessSessionId: bindingKey,
      accSessionId: opening.sessionId, generation: opening.generation, clientInstance, prior, ...openingFacts });
    await writePin({ root: pinRoot, harnessSessionId: event.sessionId, runtimeRoot: openingFacts.runtimeRoot,
      version: openingFacts.version, storeVersion: openingFacts.storeVersion, clientPid });
    const participantId = adapter.participantForSession?.(event)
      ?? participantFor(adapterId, event.sessionId, context.env);
    const session = await context.service.openSession({
      ...opening,
      workspaceId: context.descriptor.id,
      participantId, displayName: participantId,
      harness: adapterId,
      parentSessionId: null,
      // Declared from what this adapter proved, not from the fact that it is an
      // adapter at all. A peer reading the roster can then tell a session whose
      // writes can be stopped from one whose cannot.
      // Which checkout this agent is in. One workspace spans every worktree of
      // a repository, so this is the only thing that distinguishes them.
      ...metadata,
      descriptor: context.descriptor,
    });
    const hookBinding = { accSessionId: session.sessionId, generation: session.generation,
      ...clientFacts, clientPid, clientInstance };
    const openedFacts = await runtimeFacts(import.meta.url);
    await storeSessionBinding({ runtimeDir: paths.root, deadlineAt: deadline, harnessSessionId: bindingKey,
      ...hookBinding, ...openedFacts });
    await writePin({ root: pinRoot, harnessSessionId: event.sessionId, runtimeRoot: openedFacts.runtimeRoot,
      version: openedFacts.version, storeVersion: openedFacts.storeVersion, clientPid });
    return { accSessionId: session.sessionId, generation: session.generation,
      ...clientFacts, capabilities, nativeBinding: await native(hookBinding) };
  },

  async heartbeat(input) {
    const { binding, context, adapter } = input;
    if (binding === null) return {};
    await context.service.heartbeatSession({ sessionId: binding.accSessionId,
      generation: binding.generation });
    if (adapter.nativeDelivery === undefined) return {};
    const current = await context.service.locateSession(binding.accSessionId);
    if (current?.record.state !== "open" || current.record.generation !== binding.generation) return {};
    // Kimi is the first native transport with a real idle heartbeat. Rebind
    // from that fresh client event instead of renewing a lease through the
    // resume-capable HTTP status route. The heartbeat is lifecycle-locked and
    // an open generation is required, so it cannot open a replacement session.
    const { nativeBinding } = await HANDLERS.sessionStart(input);
    return { nativeBinding };
  },

  async sessionEnd({ binding, context, event, paths, adapter, deadline, bindingKey = event.sessionId }) {
    if (binding === null) return {};
    await retireNativeBinding({ adapter, service: context.service, sessionId: binding.accSessionId,
      generation: binding.generation, runtimeDir: paths.root,
      timeoutMs: Math.max(1, Math.min(200, deadline - Date.now())) });
    const owner = { sessionId: binding.accSessionId, generation: binding.generation };
    const current = await context.service.locateSession(binding.accSessionId);
    if (current?.record.generation === binding.generation && current.record.state === "open") {
      await context.service.closeSession({ ...owner, endReason: event.endReason ?? null });
    } else {
      // Close may have committed before this hook died. Retire only the old
      // endpoint and binding; do not close a replacement or repeat a close event.
      await context.service.clearDeliveryBinding(owner);
    }
    await clearSessionBinding({ runtimeDir: paths.root, deadlineAt: deadline, harnessSessionId: bindingKey });
    await clearPin({ root: managerRootFor(context.dataHome), harnessSessionId: event.sessionId });
    const diagnosticDeadline = nativeDiagnosticDeadline(deadline);
    if (diagnosticDeadline !== null) {
      await clearNativeAttempt({ runtimeDir: paths.root, harnessSessionId: event.sessionId,
        ...binding, deadlineAt: diagnosticDeadline });
    }
    return {};
  },

  async beforeTurn(input) {
    const { binding, context, adapter, event, paths, deadline, bindingKey = event.sessionId } = input;
    if (binding === null) {
      // SessionStart can be skipped when an automatic runtime refresh races
      // process admission. A genuine prompt is the next safe proof that this
      // native conversation exists, and it is already inside the same
      // lifecycle mutex as startup. Reuse that opening path so publication,
      // crash recovery, client facts, and the native handshake stay atomic.
      const started = await HANDLERS.sessionStart(input);
      const fresh = await loadSessionBinding({ runtimeDir: paths.root,
        harnessSessionId: bindingKey });
      const offered = await nativeActivationHintFor({ adapter, event,
        nativeBinding: started.nativeBinding, binding: fresh, context, paths, deadline });
      const turn = await projectActivation({ ...input, binding: fresh }, offered);
      return { ...turn, nativeBinding: started.nativeBinding };
    }
    const current = await context.service.locateSession(binding.accSessionId);
    if (current === null
      || current.record.state === "closed" && current.record.generation === binding.generation) {
      // A solo detach removes its ephemeral record; a durable close retains it.
      // Both end the ACC incarnation while the native conversation may continue.
      // Only a genuine user turn can start another one; tool hooks cannot. Reuse
      // the crash-safe opening path, retaining its full published client facts
      // and its single native handshake rather than binding a second time.
      const started = await HANDLERS.sessionStart(input);
      const fresh = await loadSessionBinding({ runtimeDir: paths.root,
        harnessSessionId: bindingKey });
      const offered = await nativeActivationHintFor({ adapter, event,
        nativeBinding: started.nativeBinding, binding: fresh, context, paths, deadline });
      const turn = await projectActivation({ ...input, binding: fresh }, offered);
      return { ...turn, nativeBinding: started.nativeBinding };
    }
    // A start that could not find its client opened the session without it:
    // on 2026-10-12, at load average 56-84, the table read outlasted its limit.
    // Every turn looks again until the client is found; nothing else would,
    // and the session would stay without live delivery for its whole life.
    // Only the open generation this binding names is rebound; a stale binding
    // never reaches the start path, whatever the table says.
    const known = Number.isInteger(binding.clientPid) && binding.clientPid > 0;
    const bindable = current.record.state === "open" && current.record.generation === binding.generation;
    const found = known || !bindable || clientOf(adapter).command === null ? null
      : await readClientTable(input.readProcessTable, adapter, deadline);
    const lateClient = found !== null
      && resolveClient({ table: found, from: process.pid, ...clientOf(adapter) }) !== null;
    if (lateClient || clientGone(binding)) {
      // The client this session was bound to has exited, and a turn arrived
      // anyway: the client restarted under the same conversation. Antigravity
      // 2.0 reopens a conversation without a second SessionStart, so without
      // this the session stayed bound to a dead process and lost live delivery
      // for good. The start path finds the client running now, keeps this ACC
      // session and generation, and binds again. A client found only now
      // takes the same path, with the table this turn already read.
      const started = await HANDLERS.sessionStart({ ...input, clientRestarted: true,
        ...(lateClient ? { tableRead: Promise.resolve(found) } : {}) });
      const fresh = await loadSessionBinding({ runtimeDir: paths.root,
        harnessSessionId: bindingKey });
      const offered = await nativeActivationHintFor({ adapter, event,
        nativeBinding: started.nativeBinding, binding: fresh, context, paths, deadline });
      const turn = await projectActivation({ ...input, binding: fresh }, offered);
      return { ...turn, nativeBinding: started.nativeBinding };
    }
    // A turn is the clearest sign a session is alive. Never a reason to fail:
    // this runs in front of somebody's prompt.
    await context.service.heartbeatSession({ sessionId: binding.accSessionId,
      generation: binding.generation });
    // A native transport that became ready only after SessionStart is picked
    // up here and a live lease is renewed: bounded, fail-open, never on a guard.
    // A launch's registration did that at the start of this same hook.
    const nativeBinding = input.clientInstance !== undefined ? undefined
      : await bindNative({ adapter, event, hookBinding: binding,
        clientVersion: binding.clientVersion, platform: binding.platform, context, paths,
        deadline });
    const offered = await nativeActivationHintFor({ adapter, event, nativeBinding,
      binding, context, paths, deadline });
    const turn = await projectActivation(input, offered);
    return nativeBinding === undefined ? turn : { ...turn, nativeBinding };
  },

  /**
   * The end of a turn, for a client that can hold one open.
   *
   * A peer message that arrives while the model is producing its last answer
   * has no next invocation to ride on, and would otherwise wait for the next
   * user prompt - which can be hours. A client whose end-of-turn hook can
   * continue the turn (`continueTurnOutcome`) gets that message now instead.
   *
   * Only for peer bodies the projector actually offers. Continuing a turn costs
   * the operator a model invocation, so an owner header, an attention count or
   * a degradation notice is never a reason to. The adapter owns the shape and
   * the ceiling, and reads its own counter from the payload handed back to it;
   * when it declines, it prints nothing, no offer is recorded, and the body
   * stays queued for the next invocation. Every failure ends the turn normally.
   */
  async turnEnd(input) {
    const { binding, context, adapter, payload } = input;
    if (binding === null) return {};
    // Landing is an aid: where it cannot start, the turn ends as it would without it.
    const landing = await enterLandingPeriod(context.paths.root,
      { deadlineAt: Date.now() + (input.deadline - Date.now()) * 0.3 }).catch(() => null);
    if (typeof adapter.continueTurnOutcome !== "function" && landing === null) return {};
    if (typeof adapter.continueTurnOutcome !== "function") return landAtTurnEnd(input, landing);
    const current = await context.service.locateSession(binding.accSessionId);
    if (current === null || current.record.state !== "open"
      || current.record.generation !== binding.generation) return landing === null ? {} : landAtTurnEnd(input, landing);
    // A repeat is a body the model may already have. It rides on the next
    // turn that happens anyway and never buys a model call of its own. Clients
    // that charge for continuation decide from the recorded recipient opt-in.
    const { policy: livePolicy } = await readInstalledLivePolicyState({
      dataHome: context.dataHome, adapterId: adapter.id });
    const turn = await projectTurn({ ...input, repeats: false,
      render: (text, { messageIds = [] } = {}) => adapter.continueTurnOutcome({ reason: text,
        messageIds, payload, livePolicy,
        clientVersion: binding.clientVersion, platform: binding.platform }) });
    if ((turn.offerInputs ?? []).length > 0) return turn;
    return landing === null ? {} : landAtTurnEnd(input, landing);
  },

  async beforeTool({ binding, context, event, adapter }) {
    if (binding === null) return { decision: "allow" };
    if (event.targets.length === 0) {
      // A shell command is work too. The refresh below sat behind the write
      // guard, so a turn spent in the shell went stale three minutes in, measured
      // on 0.8.1. With no guard read to borrow from, the session's own record is
      // the narrow read that says whether a heartbeat is due.
      const own = await context.service.locateSession(binding.accSessionId).catch(() => null);
      if (own !== null && needsRefresh(own.record.heartbeatAt, Date.now())) {
        await context.service.heartbeatSession({ sessionId: binding.accSessionId,
          generation: binding.generation }).catch(() => null);
      }
      // The runner cannot tell what a shell command touches. Saying so is the
      // honest answer; guessing would block work at random and miss real writes.
      return { decision: "allow", unguarded: true };
    }

    // The narrow read: who holds a live claim, and what that owner is called.
    // `collectStatus` answers a person's question and reads the whole store,
    // which put the cost of guarding one write in proportion to every message
    // the workspace had ever carried. This runs in front of every file an agent
    // writes, and the budget that keeps it from failing open is five seconds.
    const status = await context.service.guardState({
      workspaceId: context.descriptor.id });
    // A turn that runs for half an hour is one turn, and a session working that
    // hard should not look dead to its peers. Written at most twice a cadence,
    // so guarding a write stays a read in the ordinary case.
    const mine = status.participants
      .find(participant => participant.sessionId === binding.accSessionId);
    if (mine !== undefined && needsRefresh(mine.heartbeatAt, Date.now())) {
      await context.service.heartbeatSession({ sessionId: binding.accSessionId,
        generation: binding.generation }).catch(() => null);
    }
    // Anchored to the repository, not to wherever this session was started. A
    // session opened in `repo/src` relativised the same file to
    // `file:physics.mjs` where one at `repo` called it `file:src/physics.mjs`,
    // so a claim on either did not cover the other and both agents edited it
    // freely. Repository-relative is also the convention every documented claim
    // already uses - `file:packages/core/**` means one thing in a project.
    //
    // A declared config is the exception: its roots are the stated boundary, and
    // they may deliberately not be the checkout.
    const root = context.descriptor.source === "git" && context.descriptor.git !== undefined
      ? context.descriptor.git.worktreeRoot
      : context.descriptor.roots[0];
    const resolved = await Promise.all(event.targets
      .map(target => canonicalTarget(context.realpath, target, event.cwd)));
    const wanted = resolved
      .map(target => resourceFor(root, target))
      .filter(resource => resource !== null);

    const blocking = status.claims.find(claim =>
      claim.enforcement === "guarded"
      && claim.ownerSessionId !== binding.accSessionId
      && wanted.some(resource => covers(claim.resource, resource)));

    if (blocking === undefined) return { decision: "allow" };
    const owner = status.participants
      .find(participant => participant.sessionId === blocking.ownerSessionId);
    const reason = `${blocking.resource} is claimed by ${owner?.participantId
      ?? blocking.ownerSessionId} (session ${blocking.ownerSessionId})`;
    // How a denial is expressed is the adapter's business, and the four do not
    // agree on the modality, let alone the shape: three answer with JSON on
    // stdout, Codex denies by exiting 2 with the reason on stderr.
    return { decision: "deny", ...adapter.denyOutcome(reason) };
  },
};

/**
 * Run one hook invocation.
 *
 * Every failure path ends in "allow, exit 0". A coordination tool that can stop
 * someone's session from working is worse than no coordination at all, so the
 * only thing this function refuses to do is fail closed.
 */
export async function runHook({ adapterId, payload, adapters, dataHome, env,
  // The arguments the client's hook command carried, after the adapter id.
  // Most clients name the event inside the payload and their adapters ignore
  // this; Antigravity CLI sends no `hook_event_name` at all, and two of its
  // four events hand over byte-identical envelopes - so for that client the
  // registered command's own argument is the only thing that knows which hook
  // ran. Passed to every adapter, read by the ones that need it.
  args = [],
  runtime = defaultRuntime(), budgetMs = DEFAULT_BUDGET_MS,
  readProcessTable = defaultReadProcessTable,
  probeClientVersion = defaultProbeClientVersion,
  platform = `${process.platform}-${process.arch}`, includeSessions = false,
  clientPid = process.ppid }) {
  const deadline = Date.now() + budgetMs;
  // When the hook began: landing tells a late tool call of an earlier turn by it.
  const calledAt = runtime.clock.now();
  const fallback = { stdout: "", exitCode: 0, decision: "allow", sessions: [], deadlineAt: deadline,
    commitOffers: async () => {} };
  // Where the hook is, so a budget that runs out can say which step held it.
  const trail = { phase: "reading the hook event" };
  const mark = phase => { trail.phase = phase; };
  const execute = async () => {
    assertHookBudget(deadline);
    const adapter = adapters?.[adapterId];
    if (adapter === undefined) throw new Error(`no adapter named ${adapterId}`);

    const event = await adapter.normalizeHook(payload, { args });
    trail.kind = event.kind;
    const launched = typeof adapter.launchOfHook === "function";
    const launch = launched ? adapter.launchOfHook(payload) : null;
    // A client that proves its sessions by launch gets nothing without a proof.
    if (launched && launch === null) return fallback;
    if (launched && ["sessionStart", "beforeTurn"].includes(event.kind)) {
      mark("registering the session");
      const registration = await registerNativeSession({ adapterId, adapters, event: { cwd: event.cwd },
        clientPid, dataHome, env, runtime, budgetMs: Math.max(1, deadline - Date.now()),
        probeClientVersion, platform, mcpLaunch: launch });
      if (!registration.registered || event.kind === "sessionStart") return fallback;
    }
    const bindingKey = bindingKeyOf({ proven: launched, adapterId, sessionId: event.sessionId });
    // A session start reads the process table once, and it depends on nothing
    // below: it starts now, while the store opens. On Windows it is the part
    // of a start that runs another program.
    const tableRead = event.kind !== "sessionStart" || (adapter.client?.command ?? null) === null
      ? null : readClientTable(readProcessTable, adapter, deadline);
    tableRead?.catch(() => {});
    mark("finding the workspace");
    const context = await openContext({
      event: launched ? { ...event, kind: "observe", sessionId: bindingKey } : event,
      adapterId, dataHome, runtime, env, deadline });
    if (adapter.ownerArguments !== false) {
      assertOwnerQuotable(context.workspaceCwd, context.workspaceRef, String(platform).split("-")[0]);
    }
    const handler = HANDLERS[event.kind];
    const lifecycle = ["sessionStart", "sessionEnd", "beforeTurn"].includes(event.kind)
      || (event.kind === "heartbeat" && adapter.nativeDelivery !== undefined);
    const invoke = async () => {
      assertHookBudget(deadline);
      if (lifecycle) {
        mark("opening the store");
        // A previous holder may have died after journalling its session while
        // this process waited. Recover that write before interpreting its binding.
        const store = await openFilesystemStore({ root: context.paths.root, clock: runtime.clock,
          ids: runtime.ids, workspaceId: context.descriptor.id, deadlineAt: deadline });
        context.service = createCoordinationService({ store, clock: runtime.clock, ids: runtime.ids });
      }
      mark("reading the session binding");
      const binding = await loadSessionBinding({ runtimeDir: context.paths.root,
        harnessSessionId: bindingKey });
      assertHookBudget(deadline);
      // Registration published this launch in the binding. A launch that another
      // one has replaced acts for nobody, so its late hook changes nothing.
      // An end is sent by a client that is leaving, so it may no longer be the
      // parent of this process; the proof names the client that held the launch.
      if (launched) {
        const launchPid = event.kind === "sessionEnd" ? launch.clientPid : clientPid;
        const owner = { root: context.paths.root, sessionId: bindingKey, instance: launch.instance };
        if (binding?.clientInstance !== launch.instance) {
          // The end can overtake a registration of the same launch. The launch is
          // over either way, so a registration that still waits opens nothing.
          if (event.kind === "sessionEnd") await retireNativeOwner(owner);
          return {};
        }
        if (binding.clientPid !== launchPid || await isNativeOwnerRetired(owner)) return {};
      }
      mark("handling the event");
      const hint = event.kind !== "beforeTurn" || binding === null || adapter.ownerArguments === false ? null
        : await hintFor({ context, event, binding, deadlineAt: Math.min(Date.now() + budgetMs * 0.2, deadline) });
      // The raw payload goes to a handler only to be handed back to the adapter
      // that produced it; nothing in core reads it.
      const result = handler === undefined ? {} : await handler({ context, adapter, adapterId,
        event: launched ? { ...event, instance: launch.instance } : event,
        ...(launched ? { clientInstance: launch.instance, knownClientPid: clientPid, pins: false,
          prior: binding } : {}),
        binding, bindingKey, paths: context.paths, payload, landingHint: hint,
        readProcessTable, probeClientVersion, platform, deadline, tableRead, mark });
      const note = { beforeTurn: noteTurnStart, beforeTool: noteToolCall }[event.kind];
      const period = note === undefined ? null : await enterLandingPeriod(context.paths.root,
        { deadlineAt: Math.min(Date.now() + budgetMs * 0.3, deadline - budgetMs * 0.3) }).catch(() => null);
      if (period !== null) {
        mark("noting where the session works");
        const owner = await loadSessionBinding({ runtimeDir: context.paths.root, harnessSessionId: bindingKey });
        // Landing is an aid: the client waits for it at most this part of the hook's
        // budget, as much again stays for what the hook came for, and it goes on without a note.
        const share = budgetMs * 0.3;
        if (owner !== null) {
          await note({ root: context.paths.root, clock: runtime.clock,
            deadlineAt: Math.min(Date.now() + share, deadline - share),
            sessionId: owner.accSessionId, cwd: event.cwd, targets: event.targets, turnId: event.turnId, period, calledAt,
            openSessions: () => openBeside({ context, sessionId: owner.accSessionId }) }).catch(() => {});
          if (result.landingHintIncluded) {
            await noteHinted({ root: context.paths.root, clock: runtime.clock, deadlineAt: Math.min(Date.now() + share, deadline),
              sessionId: owner.accSessionId, hinted: true }).catch(() => {});
          }
        }
      }
      delete result.landingHintIncluded;
      // A start in a session known here is a new or shortened context, which no longer holds the hint.
      if (event.kind === "sessionStart" && binding !== null) {
        await forgetHint({ context, clock: runtime.clock, binding,
          deadlineAt: Math.min(Date.now() + budgetMs * 0.2, deadline) }).catch(() => {});
      }
      return appendToolOwner(appendStartOwner(result, { event, context, adapter }),
        { event, binding, context, adapter });
    };
    if (lifecycle) mark("waiting for the session lock");
    const work = lifecycle
      ? withSessionLifecycle({ root: context.paths.root, sessionId: bindingKey,
        clock: runtime.clock, deadlineAt: deadline }, invoke)
      : invoke();
    // Keep the late continuation's result private. Once the budget wins, it
    // cannot change the fail-open answer or restore withdrawn output/offers.
    const result = { ...fallback, ...await work };
    assertHookBudget(deadline);
    const offerInputs = result.offerInputs ?? [];
    const noticeInputs = result.noticeInputs ?? [];
    let commitPromise = null;
    result.commitOffers = () => {
      if (commitPromise !== null) return commitPromise;
      commitPromise = (async () => {
        for (const input of offerInputs) {
          assertHookBudget(deadline, "hook budget exhausted before offer commit");
          await context.service.recordOfferSucceeded({ ...input, deadlineAt: deadline });
        }
        // A notice that cannot be recorded (the session closed meanwhile, or
        // the budget ran out) is shown again next turn. That must not report
        // the offers above, already committed, as failed.
        for (const input of noticeInputs) {
          try {
            assertHookBudget(deadline, "hook budget exhausted before notice commit");
            await context.service.recordNotices(input);
          } catch { /* shown again next turn */ }
        }
      })();
      return commitPromise;
    };
    delete result.offerInputs;
    delete result.noticeInputs;

    // Who is present, for a caller that asks; the hook entry point never does.
    // Reading it took the whole store a second time on every hook, 0.4 s to 4 s
    // of the five-second budget in real workspaces (#298).
    if (includeSessions) {
      mark("reading the status");
      const status = await context.service.collectStatus({
        workspaceId: context.descriptor.id });
      assertHookBudget(deadline);
      result.sessions = status.participants.filter(p => p.presence !== "offline");
    }
    result.service = context.service;
    return result;
  };

  let timer;
  try {
    // One budget covers normalization, discovery, recovery, handling and the
    // final status read. Store/binding deadlines fence undecided writes; an
    // activated journal still completes under its writer lock after expiry.
    const budget = new Promise(resolve => {
      timer = setTimeout(() => resolve({ ...fallback, timedOut: true, phase: trail.phase }),
        Math.max(0, deadline - Date.now()));
    });
    return await Promise.race([execute(), budget]);
  } catch (error) {
    const failureCode = error instanceof AccError && KNOWN_FAILURES.has(error.details?.reasonCode)
      ? error.details.reasonCode : null;
    return { ...fallback, failed: true, reason: error.message,
      ...(failureCode === null ? {} : { failureCode }),
      ...(failureCode === "store_migration_required"
        ? { stdout: migrationNotice(adapters?.[adapterId], trail.kind) } : {}),
      ...(Date.now() >= deadline ? { timedOut: true, phase: trail.phase } : {}) };
  } finally {
    clearTimeout(timer);
  }
}

// What a person reads when their workspace's store waits for its migration: a
// client that shows hook output to the user says so, instead of the stderr line
// no client showed (2026-10-06). Never a hook input or error text.
const MIGRATION_NOTICE = "ACC: coordination is paused in this workspace until its store moves "
  + "to the new format. ACC does this by itself once older ACC clients have stopped; to do it "
  + "now, stop them and run: acc doctor --migrate-store";
function migrationNotice(adapter, kind) {
  if (typeof adapter?.failOpenNotice !== "function" || typeof kind !== "string") return "";
  try {
    const rendered = adapter.failOpenNotice({ kind, message: MIGRATION_NOTICE });
    return typeof rendered === "string" ? rendered : "";
  } catch {
    return "";
  }
}

/**
 * The session an adapter-verified launch last held at this address, as the
 * binding that should name it. The binding is only an index: when it is lost,
 * the store still knows the exact generation, its claims and its launch.
 */
export async function ownedSession({ store, workspaceId, adapterId, participantId, lifecycle, deadline }) {
  if (await store.stateRecord(workspaceId, "participant", participantId) === null
    && await store.ephemeral.get("participant", participantId) === null) return null;
  // Promotion writes the durable record before it removes the ephemeral one, so
  // this order sees a session that moves between the two reads.
  const ephemeral = await store.ephemeral.list("session");
  const { sessions } = await store.snapshot(workspaceId, { kinds: ["session"] });
  const isRetired = await retiredNativeOwners(lifecycle);
  assertHookBudget(deadline);
  // A launch is retired before its successor opens, so the one not retired is
  // current whatever the clock says. Time only orders what that leaves equal.
  let latest = null;
  let best = null;
  for (const tier of [sessions, ephemeral]) {
    for (const item of tier) {
      if (item.harness !== adapterId || item.participantId !== participantId
        || item.extensions?.ownerToken === undefined) continue;
      const rank = [Number(!isRetired(item.extensions.ownerToken)), Number(item.state === "open"),
        Date.parse(item.startedAt)];
      const differs = best === null ? 0 : rank.findIndex((value, index) => value !== best[index]);
      if (best === null || differs !== -1 && rank[differs] > best[differs]) { latest = item; best = rank; }
    }
  }
  return latest === null ? null : { accSessionId: latest.sessionId, generation: latest.generation,
    clientInstance: latest.extensions.ownerToken, clientPid: latest.pid };
}

/**
 * Register a client session before its first turn (#167).
 *
 * Exactly what SessionStart writes - binding, session, native binding and its
 * diagnostic - under the same per-session lifecycle lock, so the chat's first
 * real hook finds the binding and resumes this session instead of opening a
 * second one. The caller is a peer's process, so the client's pid is handed
 * over, the caller's own ACC_PARTICIPANT never names the chat, and nothing is
 * pinned or printed. A session that already has a binding is left alone.
 * Never throws: status must not fail because of it.
 */
export async function registerNativeSession({ adapterId, adapters, event: target, clientPid,
  workspaceId, dataHome, env = {}, runtime = defaultRuntime(), budgetMs = DEFAULT_BUDGET_MS,
  probeClientVersion: probeInstalledVersion = defaultProbeClientVersion,
  platform = `${process.platform}-${process.arch}`, mcpLaunch }) {
  const deadline = Date.now() + budgetMs;
  const skipped = reason => ({ registered: false, reason });
  const register = async () => {
    const adapter = adapters?.[adapterId];
    if (adapter === undefined || !Number.isInteger(clientPid) || clientPid <= 0) return skipped("unsupported");
    const shared = typeof adapter.authorizeMcpSession === "function";
    if (mcpLaunch !== undefined && !shared) return skipped("unsupported");
    const resolvedDataHome = dataHome ?? platformDataHome({ env });
    const verifyOwner = () => adapter.authorizeMcpSession({
      launch: mcpLaunch, target, clientPid, dataHome: resolvedDataHome,
      timeoutMs: Math.max(1, Math.min(1_500, deadline - Date.now())) });
    const owner = shared ? await verifyOwner() : null;
    if (shared && (typeof owner?.instance !== "string" || owner.instance === "")) return skipped("unauthorized");
    assertHookBudget(deadline);
    const normalized = normalizedEvent({ kind: "sessionStart", sessionId: owner?.event.sessionId ?? target?.sessionId,
      cwd: owner?.event.cwd ?? target?.cwd });
    const event = owner ? { ...owner.event, instance: owner.instance, ...normalized } : normalized;
    const clientInstance = owner?.instance;
    // A verified launch can name the version it runs. The client on PATH can be
    // another one, and can take longer to answer than a hook may wait.
    const probeClientVersion = typeof owner?.clientVersion === "string"
      ? async () => owner.clientVersion : probeInstalledVersion;
    const participantId = shared ? adapter.participantForSession?.(event) : null;
    if (shared && (participantId == null || owner.participantId !== participantId)) {
      return skipped("unauthorized");
    }
    const bindingKey = bindingKeyOf({ proven: shared, adapterId, sessionId: event.sessionId });
    const { ACC_PARTICIPANT: _callerName, ...hostEnv } = env;
    // A hook's first event chooses the room its session keeps. A verified launch
    // names its own workspace, so observe here: a refused launch must not bind
    // the session to the room it was refused in.
    const context = await openContext({ event: shared ? { ...event, kind: "observe", sessionId: bindingKey } : event,
      adapterId, dataHome, runtime, env: hostEnv, deadline });
    if (workspaceId !== undefined && context.descriptor.id !== workspaceId) return skipped("other_workspace");
    // A checkout can change the workspace it declares after its launch was authorized.
    if (owner?.workspaceId !== undefined && owner.workspaceId !== context.descriptor.id) return skipped("unauthorized");
    const lifecycle = { root: context.paths.root, sessionId: bindingKey };
    return withSessionLifecycle({ ...lifecycle, clock: runtime.clock, deadlineAt: deadline }, async () => {
      // Recover interrupted store writes before comparing the native owner.
      const store = await openFilesystemStore({ root: context.paths.root, clock: runtime.clock,
        ids: runtime.ids, workspaceId: context.descriptor.id, deadlineAt: deadline });
      context.service = createCoordinationService({ store, clock: runtime.clock, ids: runtime.ids });
      assertHookBudget(deadline);
      let binding = await loadSessionBinding({ runtimeDir: context.paths.root, harnessSessionId: bindingKey });
      if (binding !== null && !shared) return skipped("known");
      if (binding === null && shared) {
        binding = await ownedSession({ store, workspaceId: context.descriptor.id, adapterId, participantId, lifecycle,
          deadline });
        if (binding !== null) {
          await storeSessionBinding({ runtimeDir: context.paths.root, harnessSessionId: bindingKey,
            deadlineAt: deadline, ...binding, ...await runtimeFacts(import.meta.url) });
        }
      }
      const locate = () => context.service.locateSession(binding.accSessionId, context.descriptor.id);
      let located = binding === null ? null : await locate();
      // A successor stopped between its provisional binding and its session:
      // nothing replaced the finished session yet, so judge this launch by it.
      if (located === null && binding?.prior !== undefined) {
        binding = binding.prior;
        located = await locate();
      }
      let incumbent = false;
      let supersededInstance;
      let prior;
      if (binding !== null) {
        const record = located?.record;
        const matches = record?.generation === binding.generation && record.harness === adapterId
          && record.participantId === participantId;
        // After an interrupted handoff the binding can still name the prior
        // launch. The session store agrees with the checks made by tool writes.
        const previousInstance = (matches ? record.extensions?.ownerToken : undefined) ?? binding.clientInstance;
        const previousPid = (matches ? record.pid : undefined) ?? binding.clientPid;
        incumbent = matches && previousPid === clientPid && previousInstance === clientInstance;
        if (previousInstance !== clientInstance) supersededInstance = previousInstance;
        if (!matches) binding = null;
        else if (incumbent && binding.clientInstance === clientInstance && binding.clientPid === clientPid
          && record.extensions?.ownerToken === clientInstance) {
          // A short discovery call may have opened presence before its wake
          // handshake ran out of time. Retry delivery without replacing the
          // exact generation, and renew an expired lease on later discovery.
          if (record.state === "open") {
            const live = await store.ephemeral.get("deliveryBinding", record.sessionId);
            if (live?.generation !== record.generation || live.retiredAt != null
              || !(Date.parse(live.leaseUntil) > Date.parse(context.service.clock.now()))) {
              try {
                const clientVersion = binding.clientVersion ?? await probeClientVersion(adapter, {
                  timeoutMs: Math.max(1, Math.min(1_000, deadline - Date.now())),
                });
                // A first probe that ran out of time left the session without a
                // version, and live delivery needs one at every bind.
                if (binding.clientVersion === undefined && clientVersion) {
                  binding = { ...binding, clientVersion, platform };
                  await storeSessionBinding({ runtimeDir: context.paths.root, harnessSessionId: bindingKey,
                    deadlineAt: deadline, ...binding, ...await runtimeFacts(import.meta.url) });
                }
                await bindNative({ adapter, event, hookBinding: binding, clientVersion,
                  platform, context, paths: context.paths, deadline });
              } catch { /* Delivery can fail open; never discard an authenticated owner. */ }
            }
          }
          // Do not reopen an explicitly finished session on a tool retry from
          // this launch. A genuine fresh launch can allocate a new generation.
          return mcpLaunch === undefined ? skipped("known") : {
            registered: true, sessionId: record.sessionId, generation: record.generation,
            participantId, workspaceId: context.descriptor.id, ownerToken: clientInstance,
          };
        } else if (record.state !== "open") {
          if (incumbent) {
            if (mcpLaunch === undefined) return skipped("known");
            if ((await verifyOwner())?.instance !== clientInstance) return skipped("unauthorized");
            const adopted = await context.service.resumeSession({ sessionId: record.sessionId,
              generation: record.generation, ownerToken: clientInstance, adoptClosedOwner: true });
            return adopted === null ? skipped("known") : { registered: true,
              sessionId: adopted.sessionId, generation: adopted.generation, ownerToken: clientInstance,
              participantId, workspaceId: context.descriptor.id };
          }
          prior = binding;
          binding = null;
        } else if (!incumbent && previousPid && !clientGone({ clientPid: previousPid })) {
          const previousOwnerActive = typeof adapter.isMcpSessionOwnerActive === "function"
            ? await adapter.isMcpSessionOwnerActive({ dataHome: resolvedDataHome,
              instance: previousInstance, sessionId: event.sessionId, clientPid: previousPid })
            : previousPid !== clientPid;
          if (previousOwnerActive) return skipped("owner_still_running");
          assertHookBudget(deadline);
        }
      }
      // A launch proof read before the lifecycle lock may have been released
      // while we waited. In particular it must never retake a resumed session.
      if (shared) {
        if (!incumbent && await isNativeOwnerRetired({ ...lifecycle, instance: clientInstance })) {
          return skipped("owner_retired");
        }
        if ((await verifyOwner())?.instance !== clientInstance) return skipped("unauthorized");
        // Persist retirement before replacing the binding. If interrupted,
        // the still-current launch keeps its finish retry until superseded.
        if (supersededInstance !== undefined) {
          assertHookBudget(deadline);
          await retireNativeOwner({ ...lifecycle, instance: supersededInstance });
        }
      }
      assertHookBudget(deadline);
      const started = await HANDLERS.sessionStart({ event, context, adapter, adapterId, binding,
        bindingKey, clientInstance, prior, paths: context.paths, readProcessTable: async () => new Map(), probeClientVersion,
        platform, deadline, knownClientPid: clientPid, pins: false });
      const session = await context.service.locateSession(started.accSessionId);
      return { registered: true, sessionId: started.accSessionId,
        ...(shared ? { generation: session?.record.generation, ownerToken: clientInstance } : {}),
        participantId: session?.record.participantId ?? null, workspaceId: context.descriptor.id,
        nativeBinding: started.nativeBinding };
    });
  };
  let timer;
  try {
    return await Promise.race([register(), new Promise(resolve => {
      timer = setTimeout(() => resolve(skipped("timed_out")), Math.max(0, deadline - Date.now()));
    })]);
  } catch {
    return skipped("failed");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What a peer runs before it reads status (#167): ask every installed adapter
 * that can see its client's sessions for the ones ACC could register, and
 * register those in this workspace. Bounded by one budget and fail-open; the
 * answer lists what was registered and is otherwise informational.
 */
export async function registerDiscoveredSessions({ adapters, loadAdapters, workspaceId, dataHome,
  env = {}, budgetMs = process.platform === "win32" ? 5_000 : 2_500, runtime, probeClientVersion, platform }) {
  const deadline = Date.now() + budgetMs;
  const remaining = () => Math.max(0, deadline - Date.now());
  // An adapter that ignores its timeout must not hold status: its answer is
  // raced against what is left of the budget, and a late one is dropped.
  const withinBudget = work => {
    let timer;
    return Promise.race([Promise.resolve().then(work).catch(() => []),
      new Promise(resolve => { timer = setTimeout(resolve, remaining(), []); })])
      .finally(() => clearTimeout(timer));
  };
  const registered = [];
  let installed, registry = adapters;
  try {
    installed = new Set((await loadOwnership({ dataHome })).installs.map(entry => entry.adapterId));
  } catch {
    return registered;
  }
  // A caller that loads adapters on demand loads only the installed ones (#270),
  // within the same budget: a loader that fails or has not answered when it runs
  // out leaves nothing to ask, the answer for a client with no adapter.
  if (typeof loadAdapters === "function") {
    const loaded = await withinBudget(() => loadAdapters([...installed]));
    if (Array.isArray(loaded)) return registered;
    registry = loaded;
  }
  for (const adapter of Object.values(registry ?? {})) {
    if (typeof adapter?.discoverNativeSessions !== "function" || !installed.has(adapter.id)) continue;
    const found = await withinBudget(() => adapter.discoverNativeSessions({ env,
      timeoutMs: remaining() }));
    for (const candidate of Array.isArray(found) ? found : []) {
      if (remaining() === 0) return registered;
      const result = await registerNativeSession({ adapterId: adapter.id, adapters: registry,
        event: { sessionId: candidate?.sessionId, cwd: candidate?.cwd,
          instance: candidate?.instance, wakeDir: candidate?.wakeDir },
        clientPid: candidate?.clientPid,
        workspaceId, dataHome, env, budgetMs: remaining(),
        ...(runtime ? { runtime } : {}), ...(probeClientVersion ? { probeClientVersion } : {}),
        ...(platform ? { platform } : {}) });
      if (result.registered) {
        registered.push({ adapterId: adapter.id, participantId: result.participantId,
          sessionId: result.sessionId });
      }
    }
  }
  return registered;
}
