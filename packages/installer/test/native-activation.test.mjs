import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import nodeTest from "node:test";

import { applyPlan } from "../src/apply.mjs";
import { detectInstallation } from "../src/detect.mjs";
import { applyNativeActivation, livePolicyOf, shimDirFor } from "../src/native-activation.mjs";
import { loadOwnership, recordInstall } from "../src/ownership.mjs";
import { planInstallation } from "../src/plan.mjs";
import { SHIM_MARKER, writeLegacyShellActivation } from "../../../tests/helpers/legacy-shell-bootstrap.mjs";
import { posixTransportTest as test } from "../../../tests/helpers/platform-scope.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

// Kept cohesive above 300 lines because every case drives one fixture
// adapter through detection, planning, apply, and ownership on one temporary
// home; splitting would duplicate that machine and hide the lifecycle.

const PLATFORM = "darwin-arm64";
const PROBE = { supported: true, clientVersion: "2.1.258", protocolContract: "fixture-native-v1",
  executableFingerprint: null, modes: ["livePush"], reasonCode: null };
const REUSED = { kind: "native-service", serviceId: "fixture-daemon", preExisting: true,
  applyCommand: null, teardownCommand: null };

async function machine(t, { shell = "zsh" } = {}) {
  const home = await realpath(await mkdtemp(path.join(tmpdir(), "acc-native-home-")));
  const dataHome = await realpath(await mkdtemp(path.join(tmpdir(), "acc-native-data-")));
  t.after(() => Promise.all([home, dataHome].map(d => removeFixture(d))));
  const vendorDir = path.join(home, "vendor");
  await mkdir(vendorDir);
  const vendor = path.join(vendorDir, "fixture-client");
  await writeFile(vendor, "#!/bin/sh\necho 2.1.258\n", { mode: 0o700 });
  await writeFile(path.join(home, ".zshrc"), "export USER_STUFF=1\n");
  const stateRoot = path.join(dataHome, "acc");
  const context = { home, dataHome, configDir: path.join(home, ".claude"), stateRoot,
    env: { PATH: `${shimDirFor(stateRoot)}${path.delimiter}${vendorDir}`, SHELL: `/bin/${shell}` } };
  const rcFile = path.join(home, ".zshrc");
  const shimDir = shimDirFor(stateRoot);
  // The state a 0.7.x live install left: its shim and PATH block, recorded.
  const legacy = async (policy = "actionable") => {
    const shell = await writeLegacyShellActivation({ adapterId: "fixture", command: "fixture-client",
      realExecutable: vendor, prefixArgs: ["--captured"], shimDir, rcFile, dataHome });
    await recordInstall({ dataHome, adapterId: "fixture", version: "2.1.258", accVersion: "0.7.1",
      artifacts: [], deliveryPolicy: policy, nativeActivation: { livePolicy: policy,
        protocolContract: "fixture-native-v1", mechanisms: [shell] } });
    return shell;
  };
  return { home, dataHome, vendor, vendorDir, stateRoot, context, rcFile, shimDir, legacy };
}

function fixtureAdapter({ service = REUSED, probe = async () => PROBE, log = [] } = {}) {
  return {
    id: "fixture", displayName: "Fixture Client",
    client: { command: "fixture-client", certificationName: "fixture-client",
      versionArgs: ["--version"] },
    capabilities: { delivery: { livePush: true } },
    nativeDelivery: { minimum: "2.1.258",
      anchors: [{ version: "2.1.258", protocolContract: "fixture-native-v1" }],
      knownBad: [], activationKinds: ["native-service"] },
    planInstall: () => [],
    detect: async () => { log.push("detect"); return { ok: true, diagnostics: ["registered"] }; },
    install: async context => { log.push(["install", context.livePolicy]); return { changes: [] }; },
    uninstall: async () => { log.push("uninstall"); return { changes: [] }; },
    probeNativeDelivery: async () => { log.push("probe"); return probe(); },
    planNativeActivation: async () => {
      log.push("plan");
      return { eligible: true, reasonCode: null, mechanisms: [service] };
    },
  };
}

const detect = (adapter, context) => detectInstallation({ adapters: [adapter], context,
  probe: async () => "2.1.258", platform: PLATFORM, pathEnv: context.env.PATH });

const entryFor = detected => detected[0];

// The client will not change within the session, so a version the contract
// cannot order is "unsupported" rather than a retryable "degraded".
test("a client whose version cannot be read is unsupported, not degraded", async t => {
  const here = await machine(t);
  // Neither the binary's --version nor the native probe names a version.
  const adapter = fixtureAdapter({ probe: async () => ({ ...PROBE, clientVersion: null }) });
  const [entry] = await detectInstallation({ adapters: [adapter], context: here.context,
    probe: async () => "development build", platform: PLATFORM, pathEnv: here.context.env.PATH });
  assert.equal(entry.nativeDelivery.state, "unsupported");
  assert.equal(entry.nativeDelivery.reasonCode, "version_unavailable");
});

test("detection reports a closed native state and only ever probes", async t => {
  const here = await machine(t);
  // A 0.7.x shim a user edited stays on disk; detection must look past it.
  await mkdir(here.shimDir, { recursive: true });
  await writeFile(path.join(here.shimDir, "fixture-client"), `#!/bin/sh\n${SHIM_MARKER}\n`, { mode: 0o700 });
  const log = [];
  const [entry] = await detect(fixtureAdapter({ log }), here.context);
  assert.equal(entry.nativeDelivery.state, "eligible");
  assert.equal(entry.nativeDelivery.realExecutable, here.vendor,
    "the shim directory must never be the resolved executable");
  assert.deepEqual(entry.nativeDelivery.activationPlan.mechanisms.map(m => m.kind),
    ["native-service"]);
  assert.deepEqual(log, ["probe", "plan", "detect"]);
  const plain = { ...fixtureAdapter(), nativeDelivery: undefined };
  assert.equal((await detect(plain, here.context))[0].nativeDelivery.reasonCode,
    "native_delivery_unsupported");
  // No mechanism depends on the login shell any more.
  const bash = await machine(t, { shell: "bash" });
  const [onBash] = await detect(fixtureAdapter(), bash.context);
  assert.equal(onBash.nativeDelivery.state, "eligible");
  const old = await detect(fixtureAdapter({ probe: async () => ({ ...PROBE,
    protocolContract: "other-v1" }) }), here.context);
  assert.deepEqual([old[0].nativeDelivery.state, old[0].nativeDelivery.reasonCode],
    ["degraded", "protocol_mismatch"]);
});

test("policies are explicit per adapter, and an ineligible client cannot be activated",
  async t => {
    const here = await machine(t);
    const eligible = fixtureAdapter();
    const other = { ...fixtureAdapter(), id: "other", displayName: "Other",
      client: { command: "other-client" } };
    const detected = [...await detect(eligible, here.context),
      ...await detect(other, here.context)];
    const plan = planInstallation({ adapters: [eligible, other], detected, context: here.context,
      deliveryByAdapter: { fixture: "actionable" } });
    const byId = Object.fromEntries(plan.operations.map(op => [op.adapterId, op]));
    assert.equal(byId.fixture.effectiveLivePolicy, "actionable");
    assert.equal(byId.fixture.nativeActivation.livePolicy, "actionable");
    assert.match(byId.fixture.summary.join("\n"), /use the existing fixture-daemon service/);
    assert.doesNotMatch(byId.fixture.summary.join("\n"), /shim|PATH block/);
    assert.equal(byId.other.livePolicy, "off", "a missing map entry is off");
    assert.equal(byId.other.nativeActivation, undefined);
    const forced = planInstallation({ adapters: [eligible, other], detected, context: here.context,
      deliveryByAdapter: { other: "all" } });
    const otherOp = forced.operations.find(op => op.adapterId === "other");
    assert.equal(otherOp.effectiveLivePolicy, "off");
    assert.match(otherOp.deliveryDiagnostic, /client version could not be verified/);
  });

test("apply records the activation, and a second policy changes only the policy", async t => {
  const here = await machine(t);
  const log = [];
  const adapter = fixtureAdapter({ log });
  const detected = await detect(adapter, here.context);
  const apply = policy => applyPlan({ plan: planInstallation({ adapters: [adapter], detected,
    context: here.context, deliveryByAdapter: { fixture: policy } }), adapters: [adapter],
  context: here.context, dataHome: here.dataHome });

  const first = await apply("actionable");
  assert.deepEqual(first.failed, []);
  const record = (await loadOwnership({ dataHome: here.dataHome })).installs[0];
  assert.equal(livePolicyOf(record), "actionable");
  assert.equal(record.nativeActivation.protocolContract, "fixture-native-v1");
  assert.deepEqual(record.nativeActivation.mechanisms, [{ kind: "native-service",
    serviceId: "fixture-daemon", createdByAcc: false, teardownCommand: null }]);
  await assert.rejects(stat(here.shimDir), { code: "ENOENT" }, "no shim is written");
  assert.equal(await readFile(here.rcFile, "utf8"), "export USER_STUFF=1\n", "no PATH block is written");

  await apply("all");
  assert.equal(livePolicyOf((await loadOwnership({ dataHome: here.dataHome })).installs[0]), "all");
  assert.deepEqual(log.filter(item => Array.isArray(item)),
    [["install", "actionable"], ["install", "all"]]);
});

test("explicit off retires a 0.7.x shim and keeps the ordinary install", async t => {
  const here = await machine(t);
  const adapter = fixtureAdapter();
  const detected = await detect(adapter, here.context);
  await here.legacy("actionable");
  const recorded = (await loadOwnership({ dataHome: here.dataHome })).installs;
  const plan = planInstallation({ adapters: [adapter], detected, context: here.context,
    deliveryByAdapter: { fixture: "off" }, recorded });
  assert.equal(plan.operations[0].deactivation.livePolicy, "actionable");
  assert.match(plan.operations[0].summary.join("\n"), /remove shim/);
  const result = await applyPlan({ plan, adapters: [adapter], context: here.context,
    dataHome: here.dataHome });
  assert.deepEqual(result.failed, []);
  assert.equal(await readFile(here.rcFile, "utf8"), "export USER_STUFF=1\n");
  await assert.rejects(stat(path.join(here.shimDir, "fixture-client")));
  const after = (await loadOwnership({ dataHome: here.dataHome })).installs[0];
  assert.equal(after.nativeActivation, undefined);
  assert.equal(livePolicyOf(after), "off");
});

test("an install that keeps live delivery on replaces a 0.7.x shim with the planned service", async t => {
  const here = await machine(t);
  const adapter = fixtureAdapter();
  const detected = await detect(adapter, here.context);
  await here.legacy("actionable");
  const result = await applyPlan({ plan: planInstallation({ adapters: [adapter], detected,
    context: here.context, deliveryByAdapter: { fixture: "actionable" },
    recorded: (await loadOwnership({ dataHome: here.dataHome })).installs }),
  adapters: [adapter], context: here.context, dataHome: here.dataHome });
  assert.deepEqual(result.failed, []);
  await assert.rejects(stat(path.join(here.shimDir, "fixture-client")));
  assert.equal(await readFile(here.rcFile, "utf8"), "export USER_STUFF=1\n");
  assert.deepEqual((await loadOwnership({ dataHome: here.dataHome })).installs[0].nativeActivation
    .mechanisms.map(item => item.kind), ["native-service"]);
});

test("a native service is started only when absent and torn down only when ACC created it",
  async t => {
    const here = await machine(t);
    const commands = [];
    const exec = async (executable, args) => { commands.push([executable, ...args]); };
    const service = { kind: "native-service", serviceId: "vendor-daemon", preExisting: false,
      applyCommand: { executable: "/abs/vendor", args: ["daemon", "start"] },
      teardownCommand: { executable: "/abs/vendor", args: ["daemon", "stop"] } };
    const adapter = fixtureAdapter({ service });
    const detected = await detect(adapter, here.context);
    const install = await applyPlan({ plan: planInstallation({ adapters: [adapter], detected,
      context: here.context, deliveryByAdapter: { fixture: "actionable" } }), adapters: [adapter],
    context: here.context, dataHome: here.dataHome,
    activation: { exec } });
    assert.deepEqual(install.failed, []);
    assert.deepEqual(commands, [["/abs/vendor", "daemon", "start"]]);
    const record = (await loadOwnership({ dataHome: here.dataHome })).installs[0];
    const recordedService = record.nativeActivation.mechanisms.find(m => m.kind === "native-service");
    assert.equal(recordedService.createdByAcc, true);

    const uninstall = await applyPlan({ plan: planInstallation({ adapters: [adapter], detected,
      context: here.context, action: "uninstall",
      recorded: (await loadOwnership({ dataHome: here.dataHome })).installs }),
    adapters: [adapter], context: here.context, dataHome: here.dataHome, activation: { exec } });
    assert.deepEqual(uninstall.failed, []);
    assert.deepEqual(commands.at(-1), ["/abs/vendor", "daemon", "stop"]);
    assert.match(uninstall.operations[0].diagnostics.join("\n"), /stopped the vendor-daemon service/);

    // A pre-existing service is never touched, and a created one without a
    // vendor teardown is reported as retained.
    const preExisting = fixtureAdapter({ service: { ...service, preExisting: true } });
    const seen = await detect(preExisting, here.context);
    commands.length = 0;
    await applyPlan({ plan: planInstallation({ adapters: [preExisting], detected: seen,
      context: here.context, deliveryByAdapter: { fixture: "actionable" } }),
    adapters: [preExisting], context: here.context, dataHome: here.dataHome,
    activation: { exec } });
    const removal = await applyPlan({ plan: planInstallation({ adapters: [preExisting],
      detected: seen, context: here.context, action: "uninstall",
      recorded: (await loadOwnership({ dataHome: here.dataHome })).installs }),
    adapters: [preExisting], context: here.context, dataHome: here.dataHome, activation: { exec } });
    assert.deepEqual(commands, []);
    assert.match(removal.operations[0].diagnostics.join("\n"),
      /retained the vendor-daemon service \(it was reused at activation\)/);
  });

test("a hand-built shell step is refused before anything is written", async t => {
  const here = await machine(t);
  await assert.rejects(applyNativeActivation({ activation: { livePolicy: "actionable",
    protocolContract: "fixture-native-v1", mechanisms: [{ kind: "shell-bootstrap",
      command: "fixture-client", realExecutable: here.vendor, prefixArgs: [] }] } }),
  /shell-bootstrap activation was removed/);
  await assert.rejects(stat(here.shimDir));
  assert.equal(await readFile(here.rcFile, "utf8"), "export USER_STUFF=1\n");
});

test("a dry run computes the activation and executes nothing", async t => {
  const here = await machine(t);
  const commands = [];
  const adapter = fixtureAdapter({ service: { ...REUSED, preExisting: false,
    applyCommand: { executable: "/abs/vendor", args: ["daemon", "start"] } } });
  const detected = await detect(adapter, here.context);
  const plan = planInstallation({ adapters: [adapter], detected, context: here.context,
    deliveryByAdapter: { fixture: "all" } });
  const result = await applyPlan({ plan, adapters: [adapter], context: here.context,
    dataHome: here.dataHome, dryRun: true,
    activation: { exec: async (...command) => { commands.push(command); } } });
  assert.equal(result.operations[0].applied, false);
  assert.deepEqual(plan.operations[0].nativeActivation.mechanisms.map(item => item.kind),
    ["native-service"]);
  assert.deepEqual(commands, []);
  assert.deepEqual((await loadOwnership({ dataHome: here.dataHome })).installs, []);
});

test("a 0.2 ownership record keeps native delivery off and is not migrated", async t => {
  const here = await machine(t);
  const adapter = fixtureAdapter();
  const artifact = path.join(here.home, ".claude", "settings.json");
  await mkdir(path.dirname(artifact), { recursive: true });
  await writeFile(artifact, "{}\n");
  await recordInstall({ dataHome: here.dataHome, adapterId: "fixture", version: "2.1.258",
    accVersion: "0.2.0", artifacts: [{ path: artifact, kind: "merge" }] });
  const before = await readFile(path.join(here.dataHome, "acc", "installs.json"), "utf8");
  const recorded = (await loadOwnership({ dataHome: here.dataHome })).installs;
  assert.equal(livePolicyOf(recorded[0]), "off");
  assert.equal(recorded[0].nativeActivation, undefined);
  const detected = await detect(adapter, here.context);
  const plan = planInstallation({ adapters: [adapter], detected, context: here.context,
    recorded, deliveryByAdapter: {} });
  assert.equal(plan.operations[0].effectiveLivePolicy, "off");
  assert.equal(plan.operations[0].nativeActivation, undefined);
  assert.equal(plan.operations[0].deactivation, undefined);
  assert.equal(await readFile(path.join(here.dataHome, "acc", "installs.json"), "utf8"), before,
    "reading the record must not rewrite it");
});

test("uninstall is driven by the record even when the client left PATH", async t => {
  const here = await machine(t);
  const adapter = fixtureAdapter();
  const detected = await detect(adapter, here.context);
  await here.legacy("actionable");
  const gone = [{ ...detected[0], present: false, version: null,
    nativeDelivery: { state: "unsupported", reasonCode: "version_unavailable" } }];
  const plan = planInstallation({ adapters: [adapter], detected: gone, context: here.context,
    action: "uninstall", recorded: (await loadOwnership({ dataHome: here.dataHome })).installs });
  assert.equal(plan.operations[0].clientPresent, false);
  assert.equal(plan.operations[0].deactivation.livePolicy, "actionable");
  const result = await applyPlan({ plan, adapters: [adapter], context: here.context,
    dataHome: here.dataHome });
  assert.deepEqual(result.failed, []);
  assert.equal(await readFile(here.rcFile, "utf8"), "export USER_STUFF=1\n");
  assert.deepEqual((await loadOwnership({ dataHome: here.dataHome })).installs, []);
});
