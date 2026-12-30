import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { capabilityEvidence, effectiveCapabilities, evaluateNativeEligibility, mergeEnv, pathOf,
  resolveExecutable as resolveOnPath, runExecutable, validateNativeActivationPlan }
  from "@agents-can-communicate/adapter-sdk";

import { resolveExecutable, shimDirFor } from "./native-activation.mjs";

import { describeDeliveryFallback, describeNativeReason } from "./delivery-diagnostics.mjs";

const run = promisify(execFile);

// Reasons the client itself will not change within an install: unsupported,
// as opposed to degraded, which a repaired probe or shell may lift.
const STATIC_REASONS = new Set(["native_delivery_unsupported", "version_unavailable",
  "below_minimum_version", "known_bad_version"]);

const DEFAULT_PROBE_TIMEOUT_MS = 3_000;
// Inspecting a service asks the client and the system up to ten questions in a
// row: its version, its help, its features, a process, an access list. The time
// for one of them is not enough for all: on windows-latest the first inspection
// took up to 4.6 s and later ones about 1.4 s (Codex 0.165.0, 2026-12-30).
const SERVICE_PROBES = 10;
// A longer timer fires after 1 ms in Node.
const MAX_TIMER_MS = 2 ** 31 - 1;

// Clients print their version in their own shape: "codex-cli 0.147.0", a bare
// "0.36.1", a banner with the number somewhere inside. The number is extracted
// where it can be, and the raw line is kept either way - "present, version
// unreadable" is a real state and hiding it would make the client look absent.
const VERSION = /(?:^|[^0-9A-Za-z])v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)(?:\b|$)/;

/**
 * Ask the operating system what a client reports as its version.
 *
 * Spawning is the only way to know, and it is the only side effect detection
 * has: nothing is written, and a client that is not installed simply fails to
 * start.
 */
// `env` decides where the command is looked up, so detection given an
// environment finds the client on that environment's PATH.
export const spawnProbe = async (command, args, { env } = {}) => {
  // Windows finds `codex.cmd` or `claude.exe`, never the bare name, and starts a
  // .cmd only through cmd.exe.
  if (process.platform === "win32") {
    const file = await resolveOnPath(command, { pathEnv: pathOf(env ?? process.env) });
    if (file === null) throw Object.assign(new Error(`${command} is not on PATH`), { code: "ENOENT" });
    const { stdout, stderr } = await runExecutable(file, args, env === undefined ? {} : { env });
    return `${stdout}${stderr}`.trim();
  }
  const { stdout, stderr } = await run(command, args, env === undefined ? {} : { env });
  return `${stdout}${stderr}`.trim();
};

const TIMED_OUT = Symbol("timed out");
const withTimeout = (work, ms, label) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(Object.assign(
    new Error(`${label} timed out after ${ms}ms`), { [TIMED_OUT]: true })), ms);
  work.then(resolve, reject).finally(() => clearTimeout(timer));
});

/**
 * Read-only report of what is on this machine.
 *
 * One failing adapter never ends the run. A client whose config is unreadable is
 * exactly the case someone is running this command to find out about, and
 * letting it throw would hide the other three behind it.
 */
const unsupported = reasonCode => ({ state: "unsupported", reasonCode, realExecutable: null,
  probe: null, eligibility: null, activationPlan: null });
const degraded = (reasonCode, facts) => ({ state: "degraded", reasonCode, activationPlan: null,
  ...facts });

/**
 * The read-only native-delivery report for one detected client: which
 * executable a shim would exec, what the adapter's probe saw, the static
 * verdict, and the activation the adapter would ask for. Version, help, and
 * protocol probes only; never a service mutation.
 */
async function detectNative(adapter, entry, { context, platform, probeTimeoutMs, pathEnv }) {
  if (adapter.nativeDelivery === undefined) return unsupported("native_delivery_unsupported");
  try {
    const realExecutable = await resolveExecutable(adapter.client.command, { pathEnv,
      exclude: [typeof context?.stateRoot === "string" ? shimDirFor(context.stateRoot) : null] });
    if (realExecutable === null) return unsupported("version_unavailable");
    const facts = { realExecutable, probe: null, eligibility: null };
    try {
      facts.probe = await withTimeout(Promise.resolve(adapter.probeNativeDelivery({
        realExecutable, timeoutMs: probeTimeoutMs, env: context?.env })), probeTimeoutMs,
      `${adapter.id} native probe`);
    } catch {
      facts.probe = null;
    }
    try {
      facts.eligibility = evaluateNativeEligibility(adapter,
        { clientVersion: entry.version, probe: facts.probe });
    } catch {
      facts.eligibility = { eligible: false, reasonCode: "feature_probe_failed" };
    }
    if (facts.eligibility.eligible !== true) {
      const reasonCode = facts.eligibility.reasonCode ?? "feature_probe_failed";
      // A stored policy can be consented to before a service/session exists.
      // No activation is planned until the full probe passes.
      const consentAvailable = adapter.nativeDelivery.policySource === "installation-record"
        && ["native_endpoint_unavailable", "native_session_unavailable"].includes(reasonCode);
      return STATIC_REASONS.has(reasonCode)
        ? { ...unsupported(reasonCode), ...facts }
        : { ...degraded(reasonCode, facts), consentAvailable };
    }
    let activationPlan;
    try {
      activationPlan = validateNativeActivationPlan(await adapter.planNativeActivation({
        detection: { realExecutable, version: entry.version, platform, probe: facts.probe },
        context, livePolicy: null }));
    } catch {
      return degraded("feature_probe_failed", facts);
    }
    if (!activationPlan.eligible) return degraded(activationPlan.reasonCode, facts);
    return { state: "eligible", reasonCode: null, ...facts, activationPlan };
  } catch {
    return degraded("feature_probe_failed", { realExecutable: null, probe: null, eligibility: null });
  }
}

export async function detectInstallation({ adapters, context, probe = spawnProbe,
  probeTimeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
  platform = `${process.platform}-${process.arch}`,
  pathEnv = context?.env?.PATH ?? process.env.PATH ?? "" }) {
  const entries = await Promise.all([...adapters]
    // Ordered by id so two runs can be diffed, and so a plan built from this is
    // deterministic rather than dependent on registry order.
    .sort((left, right) => left.id.localeCompare(right.id))
    .map(async adapter => {
      const entry = { adapterId: adapter.id, displayName: adapter.displayName, platform,
        present: false, version: null, versionOutput: null, installed: false,
        diagnostics: [], needsAction: [], capabilities: effectiveCapabilities(adapter),
        deliveryDiagnostic: null, error: null };

      try {
        const output = await withTimeout(
          // The declared binary, never the adapter id. Guessing the id made
          // every client whose command differs from it look uninstalled.
          // On the PATH the native probes below use: a caller that passes its
          // own environment must not find a different client, or none.
          Promise.resolve(probe(adapter.client.command,
            adapter.client.versionArgs ?? ["--version"],
            { env: context?.env === undefined ? undefined : mergeEnv(process.env, context.env) })),
          probeTimeoutMs, `${adapter.id} version probe`);
        if (typeof output === "string" && output !== "") {
          entry.present = true;
          entry.versionOutput = output;
          entry.version = VERSION.exec(output)?.[1] ?? null;
        }
      } catch (error) {
        entry.error = error.message;
      }
      entry.capabilities = effectiveCapabilities(adapter,
        { clientVersion: entry.version, platform });
      entry.nativeDelivery = entry.present
        ? await detectNative(adapter, entry, { context, platform, probeTimeoutMs, pathEnv })
        : unsupported(adapter.nativeDelivery === undefined
          ? "native_delivery_unsupported" : "version_unavailable");

      if (entry.present && typeof adapter.inspectNativeServiceSetup === "function") {
        const serviceTimeoutMs = Math.min(probeTimeoutMs * SERVICE_PROBES, MAX_TIMER_MS);
        try {
          entry.nativeServiceSetup = await withTimeout(Promise.resolve().then(() =>
            adapter.inspectNativeServiceSetup({ ...context, platform, clientVersion: entry.version })),
          serviceTimeoutMs, `${adapter.id} service setup probe`);
        } catch (error) {
          entry.nativeServiceSetup = { state: "blocked", ...(error?.[TIMED_OUT] === true
            ? { reasonCode: "service_inspection_timed_out",
              diagnostic: `${adapter.displayName} service preparation was not inspected within ${serviceTimeoutMs / 1_000} s; `
                + "retry acc install, with a higher ACC_PROBE_TIMEOUT_MS if the machine stays busy" }
            : { reasonCode: "service_inspection_failed",
              diagnostic: `${adapter.displayName} service preparation could not be inspected; check the vendor service and retry install` }) };
        }
      }

      try {
        const detected = await adapter.detect({ ...context, clientVersion: entry.version,
          platform, nativeDelivery: entry.nativeDelivery });
        // An adapter that knows it cannot be installed right now says so here,
        // rather than by throwing out of install and taking every other client
        // on the machine down with it.
        if (detected.blocked) entry.blocked = detected.blocked;
        if (detected.outgoingDelivery) entry.outgoingDelivery = detected.outgoingDelivery;
        if (detected.inboundDelivery) entry.inboundDelivery = detected.inboundDelivery;
        // Whether the client asks before each ACC command, and what would stop it.
        if (detected.commandApproval) entry.commandApproval = detected.commandApproval;
        // Whether the command that starts live delivery asks first.
        if (detected.relayApproval) entry.relayApproval = detected.relayApproval;
        if (detected.nativeSetup) entry.nativeSetup = detected.nativeSetup;
        entry.diagnostics = [...(detected.diagnostics ?? [])];
        // What a person has to do, as opposed to what is true. Adapters that
        // have nothing to ask for say nothing.
        entry.needsAction = detected.needsAction ?? [];
        // "Installed" is the adapter's own answer, phrased in its own terms.
        // The installer does not second-guess it by looking at files it does
        // not understand.
        entry.installed = entry.diagnostics.some(line =>
          /registered|installed/.test(line) && !/not registered|not installed/.test(line));
      } catch (error) {
        entry.error = entry.error ?? error.message;
      }
      if (entry.nativeDelivery.state !== "eligible") {
        if (adapter.nativeDelivery !== undefined) {
          entry.deliveryDiagnostic = `${adapter.displayName} native delivery: `
            + `${describeNativeReason(entry.nativeDelivery.reasonCode, { clientVersion: entry.version,
              minimumVersion: entry.nativeDelivery.eligibility?.minimumVersion })}; `
            + `fallback: ${describeDeliveryFallback(entry)}`;
        } else if (typeof adapter.deliveryFallback?.diagnostic === "string") {
          const downgraded = adapter.capabilities?.delivery?.nextTurn === true
            && entry.capabilities?.delivery?.nextTurn !== true;
          // Name the evidence, not the version in hand: "has no certified
          // next-turn delivery" told people their own client was the problem,
          // and left them nothing to act on.
          const evidence = capabilityEvidence(adapter,
            { clientVersion: entry.version, platform }, "delivery.nextTurn");
          const named = entry.version ?? "unknown version";
          const why = evidence.reason === "older-than-evidence"
            ? `${adapter.displayName} ${named} is older than ${evidence.version}, the first `
              + "version acc verified for next-turn delivery; "
            : evidence.reason === "recorded-failure"
              ? `acc recorded that ${adapter.displayName} next-turn delivery stopped working `
                + `in ${evidence.version}; `
              : `${adapter.displayName} next-turn delivery has not been captured; `;
          entry.deliveryDiagnostic = (downgraded ? why : "") + adapter.deliveryFallback.diagnostic;
        }
        if (entry.deliveryDiagnostic !== null) entry.diagnostics.push(entry.deliveryDiagnostic);
      }
      return entry;
    }));
  return entries;
}
