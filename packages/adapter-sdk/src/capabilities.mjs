import { AccError, EXIT, assertPortableId } from "@agents-can-communicate/protocol";

import { CAPABILITY_SHAPE, freezeCapabilities, validateCertification }
  from "./certification.mjs";
import { validateNativeDeliveryContract } from "./native-delivery.mjs";

// The capability surface, documented in docs/ADAPTER_AUTHORING.md and measured
// per client in docs/CAPABILITIES.md. False is the default for every
// entry: an adapter earns a true value by implementing the method that backs it
// and by proving it in the conformance suite. Optimistic defaults are how a
// tool ends up claiming protection it cannot deliver.
export { CAPABILITY_SHAPE } from "./certification.mjs";

// Each true capability names the method that has to exist for it to be true.
const BACKING_METHOD = Object.freeze({
  "lifecycle.sessionStart": "startSession",
  "lifecycle.sessionResume": "resumeSession",
  "lifecycle.sessionEnd": "endSession",
  // A timer-driven event from the client, distinct from delivery.nextTurn: it
  // keeps presence fresh while the session is idle, which turn-driven hooks
  // cannot do.
  "lifecycle.heartbeat": "heartbeat",
  "lifecycle.childSessions": "mapChildSession",
  "context.startupInjection": "renderContext",
  "context.beforeTurnInjection": "renderContext",
  "context.safePointInjection": "renderContext",
  "guards.beforeRead": "guardRead",
  "guards.beforeWrite": "guardWrite",
  "guards.beforeShell": "guardShell",
  "delivery.nextTurn": "renderContextResult",
  "delivery.livePush": "offerMessage",
  "delivery.replyRoute": "routeReply",
});

const BASE_METHODS = Object.freeze(["detect", "install", "uninstall", "doctor",
  "normalizeHook", "renderContext"]);

// A static native-delivery contract is only honest with the three methods
// that read the client, plan its activation, and bind a live session.
const NATIVE_METHODS = Object.freeze(["probeNativeDelivery", "planNativeActivation",
  "bindNativeSession"]);

function usage(message, details = {}) {
  throw new AccError(EXIT.USAGE, message, details);
}

export function assertCapabilities(declared = {}, implementation = {}, certification) {
  const resolved = {};
  for (const [group, names] of Object.entries(CAPABILITY_SHAPE)) {
    resolved[group] = Object.fromEntries(names.map(name => [name, false]));
  }
  for (const [group, values] of Object.entries(declared)) {
    if (!Object.hasOwn(CAPABILITY_SHAPE, group)) {
      usage(`unknown capability group: ${group}`, { group });
    }
    for (const [name, value] of Object.entries(values ?? {})) {
      if (!CAPABILITY_SHAPE[group].includes(name)) {
        usage(`unknown capability: ${group}.${name}`, { group, name });
      }
      if (typeof value !== "boolean") {
        usage(`capability ${group}.${name} must be a boolean`, { group, name, value });
      }
      if (value === true) {
        const method = BACKING_METHOD[`${group}.${name}`];
        if (typeof implementation[method] !== "function") {
          usage(`capability ${group}.${name} requires ${method}()`, { group, name, method });
        }
        const client = implementation.client?.certificationName
          ?? implementation.client?.command;
        const proven = certification?.evidence.some(item => item.result === "pass"
          && item.capability === `${group}.${name}` && item.client === client);
        if (!proven) {
          usage(`capability ${group}.${name} requires passing evidence in certification`,
            { group, name, client });
        }
      }
      resolved[group][name] = value;
    }
    Object.freeze(resolved[group]);
  }
  return freezeCapabilities(resolved);
}

/**
 * The other products whose hooks one adapter serves. Antigravity 2.0 runs the
 * same `~/.gemini/config/hooks.json` as Antigravity CLI, on its own version
 * line, so its evidence is recorded under its own certification name. A
 * variant names a product, not a launch mode: one adapter's hooks, one more
 * version line.
 */
function validateClientVariants(variants, primary) {
  if (variants === undefined) return [];
  if (!Array.isArray(variants)) usage("client.variants must be an array", { variants });
  const seen = new Set([primary]);
  return variants.map((variant, index) => {
    if (variant === null || typeof variant !== "object" || Array.isArray(variant)) {
      usage(`client.variants entry ${index} must be an object`);
    }
    for (const key of Object.keys(variant)) {
      if (!["certificationName", "displayName"].includes(key)) {
        usage(`client.variants entry ${index} has unknown field ${key}`, { key });
      }
    }
    const { certificationName, displayName } = variant;
    if (typeof certificationName !== "string" || certificationName.trim() === "") {
      usage(`client.variants entry ${index} certificationName must be a non-empty string`);
    }
    if (typeof displayName !== "string" || displayName.trim() === "") {
      usage(`client.variants entry ${index} displayName must be a non-empty string`);
    }
    if (seen.has(certificationName)) {
      usage(`client.variants entry ${index} repeats ${certificationName}`, { certificationName });
    }
    seen.add(certificationName);
    return { certificationName, displayName };
  });
}

export function defineAdapter(manifest) {
  if (typeof manifest?.id !== "string") usage("an adapter must declare an id");
  assertPortableId(manifest.id, "adapter id");
  if (typeof manifest.displayName !== "string" || manifest.displayName.trim() === "") {
    usage("an adapter must declare a displayName", { id: manifest.id });
  }
  // Detection spawns this to decide whether the client is on the machine.
  // Left undeclared it used to fall back to the adapter id, so `claude_code`
  // and `gemini_cli` probed binaries that do not exist and were reported absent
  // on every machine - `acc install` silently skipped half its clients.
  const command = manifest.client?.command;
  if (typeof command !== "string" || command.trim() === "") {
    usage("an adapter must declare client.command, the binary its client installs",
      { id: manifest.id });
  }
  for (const method of BASE_METHODS) {
    if (typeof manifest[method] !== "function") {
      usage(`an adapter must implement ${method}()`, { id: manifest.id, method });
    }
  }
  const certification = validateCertification(manifest.certification);
  const known = new Set(Object.entries(CAPABILITY_SHAPE)
    .flatMap(([group, names]) => names.map(name => `${group}.${name}`)));
  const primary = manifest.client.certificationName ?? manifest.client.command;
  const clients = new Set([primary, ...validateClientVariants(manifest.client.variants, primary)
    .map(variant => variant.certificationName)]);
  for (const item of certification.evidence) {
    if (!known.has(item.capability)) {
      usage(`unknown certified capability: ${item.capability}`,
        { capability: item.capability });
    }
    if (!clients.has(item.client)) {
      usage(`certification evidence client ${item.client} does not match ${primary}`,
        { evidenceClient: item.client, client: primary });
    }
  }
  // How the hook runner learns which product and which version a session runs
  // in, from the process that runs it rather than the binary on PATH. Both are
  // optional; an adapter without them is matched by client.command.
  for (const method of ["identifyClientProcess", "clientVersionOf", "participantForSession"]) {
    if (manifest[method] !== undefined && typeof manifest[method] !== "function") {
      usage(`optional client method ${method} must be a function`, { id: manifest.id, method });
    }
  }
  // A floor said "judge later versions by this capture". Evidence now does that
  // by itself, on every platform, so the field has nothing left to express and
  // an adapter still declaring one is stale rather than strict. See
  // docs/design/2026-09-22-certification-applies-forward.md.
  if (manifest.certificationFloor !== undefined) {
    usage("certificationFloor was removed: certification evidence applies forward from the "
      + "version that recorded it", { id: manifest.id });
  }
  if (manifest.nativeBindTimeoutMs !== undefined && (!Number.isSafeInteger(manifest.nativeBindTimeoutMs)
    || manifest.nativeBindTimeoutMs < 1 || manifest.nativeBindTimeoutMs > 1_500)) {
    usage("optional nativeBindTimeoutMs must be between 1 and 1500", { id: manifest.id });
  }
  const native = {};
  for (const method of ["refreshNativeSession", "retireNativeSession", "nativeActivationHint",
    "authorizeMcpSession", "isMcpSessionOwnerActive"]) {
    if (manifest[method] !== undefined && typeof manifest[method] !== "function") {
      usage(`optional native method ${method} must be a function`, { id: manifest.id, method });
    }
  }
  // `launchOfHook(payload)` reads the launch proof a hook payload carries, as
  // `{ instance, clientPid, ... }`, or null. Declaring it says that a session of this client
  // belongs to the launch that proves it, so its hooks act only for that launch.
  if (manifest.launchOfHook !== undefined && (typeof manifest.launchOfHook !== "function"
    || typeof manifest.authorizeMcpSession !== "function"
    || typeof manifest.participantForSession !== "function")) {
    usage("optional launchOfHook must be a function and requires authorizeMcpSession() and "
      + "participantForSession()", { id: manifest.id });
  }
  // `ownerArguments: false` leaves the CLI arguments out of a turn's context, for
  // a client whose own ACC tools already act as the session.
  if (manifest.ownerArguments !== undefined && typeof manifest.ownerArguments !== "boolean") {
    usage("optional ownerArguments must be a boolean", { id: manifest.id });
  }
  // `contextReads` names the reads ACC recommends in a turn, for a client that
  // reaches ACC through tools and not through the CLI. See CLI_READS.
  if (manifest.contextReads !== undefined && !(typeof manifest.contextReads?.inbox === "string"
    && typeof manifest.contextReads.status === "string" && typeof manifest.contextReads.message === "function"
    && typeof manifest.contextReads.history === "function")) {
    usage("optional contextReads must name inbox, status, message() and history()", { id: manifest.id });
  }
  // `inboundSockets(context)` names the Unix socket paths - directories or
  // sockets - a sender connects to when this adapter's sessions receive live
  // delivery. A sandboxed sender's installer allows exactly these, so a value
  // that is not a function would silently read as "nothing to allow".
  if (manifest.inboundSockets !== undefined && typeof manifest.inboundSockets !== "function") {
    usage("optional inboundSockets must be a function", { id: manifest.id });
  }
  // `inboundLoopback(context)` declares that this adapter's sessions receive on
  // a loopback (127.0.0.1) listener. A sandboxed sender's installer allows
  // exactly that literal for any adapter declaring it, so a value that is not
  // a function would silently read as "no loopback receiver".
  if (manifest.inboundLoopback !== undefined && typeof manifest.inboundLoopback !== "function") {
    usage("optional inboundLoopback must be a function", { id: manifest.id });
  }
  // `refreshSenderPermissions(context)` rewrites only a sandboxed sender's own
  // outgoing grants after a receiver change; the installer calls it instead of
  // reinstalling the sender.
  if (manifest.refreshSenderPermissions !== undefined
    && typeof manifest.refreshSenderPermissions !== "function") {
    usage("optional refreshSenderPermissions must be a function", { id: manifest.id });
  }
  // `failOpenNotice({ kind, message })` renders a line the user sees when a hook
  // fails open for a reason the user can act on, or returns null. Only a client
  // whose hook output reaches the user declares it.
  if (manifest.failOpenNotice !== undefined && typeof manifest.failOpenNotice !== "function") {
    usage("optional failOpenNotice must be a function", { id: manifest.id });
  }
  if (manifest.nativeDelivery !== undefined) {
    const client = manifest.client.certificationName ?? manifest.client.command;
    native.nativeDelivery = validateNativeDeliveryContract(manifest.nativeDelivery,
      { certification, client, clients: [...clients] });
    for (const method of NATIVE_METHODS) {
      if (typeof manifest[method] !== "function") {
        usage(`a native delivery contract requires ${method}()`, { id: manifest.id, method });
      }
    }
  }
  return Object.freeze({
    ...manifest,
    certification,
    ...native,
    capabilities: assertCapabilities(manifest.capabilities, manifest, certification),
  });
}


