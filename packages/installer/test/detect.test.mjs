import assert from "node:assert/strict";
import { chmod, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { detectInstallation } from "../src/detect.mjs";
import { fakePath, writeFakeClient } from "../../../tests/helpers/fake-client.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

// Adapters reduced to what detection uses. The real ones are exercised in the
// install tests; here the point is the detection rules themselves.
const adapter = (id, overrides = {}) => ({
  id,
  displayName: id,
  client: { command: id, certificationName: id, versionArgs: ["--version"] },
  capabilities: { guards: { beforeWrite: true }, lifecycle: { sessionEnd: true } },
  certification: { evidence: [{ client: id, version: "0.147.0",
    platform: "darwin-arm64", capability: "guards.beforeWrite", result: "pass" }] },
  detect: async () => ({ ok: true, changes: [],
    diagnostics: ["acc plugin not registered"] }),
  ...overrides,
});

const probeFor = table => async command => table[command] ?? null;

async function home(t) {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "acc-detect-")));
  t.after(() => removeFixture(dir));
  return dir;
}

test("a workspace with no clients installed reports every one as absent", async t => {
  const context = { home: await home(t), dataHome: await home(t) };

  const detected = await detectInstallation({
    adapters: [adapter("codex"), adapter("kimi")],
    probe: probeFor({}), context });

  assert.deepEqual(detected.map(entry => entry.present), [false, false]);
  assert.deepEqual(detected.map(entry => entry.version), [null, null]);
});

test("a present client reports the version it printed", async t => {
  const context = { home: await home(t), dataHome: await home(t) };

  const detected = await detectInstallation({
    adapters: [adapter("codex"), adapter("kimi")],
    probe: probeFor({ codex: "codex-cli 0.147.0" }), context });

  const codex = detected.find(entry => entry.adapterId === "codex");
  assert.equal(codex.present, true);
  assert.equal(codex.version, "0.147.0");
  assert.equal(detected.find(entry => entry.adapterId === "kimi").present, false);
});

test("detection advertises the capabilities the observed version can reach",
  async t => {
    const context = { home: await home(t), dataHome: await home(t) };
    const beforeWrite = async (output, platform = "darwin-arm64") =>
      (await detectInstallation({ adapters: [adapter("codex")],
        probe: probeFor({ codex: output }), context, platform }))[0]
        .capabilities.guards.beforeWrite;

    assert.equal(await beforeWrite("codex-cli 0.147.0"), true);
    assert.equal(await beforeWrite("codex-cli 0.148.0"), true,
      "a release after the capture reads it");
    assert.equal(await beforeWrite("codex-cli 0.147.0", "linux-x64"), true,
      "a platform nobody captured reads it too");
    // A running client whose version cannot be read is still this client; the
    // newest evidence is the best answer available for it.
    assert.equal(await beforeWrite("build from source"), true);
    assert.equal(await beforeWrite("codex-cli 0.146.0"), false,
      "a client older than every capture stays unproven");
  });

test("a version that cannot be parsed is reported raw, not dropped", async t => {
  const context = { home: await home(t), dataHome: await home(t) };

  const detected = await detectInstallation({ adapters: [adapter("codex")],
    probe: probeFor({ codex: "a build from source" }), context });

  // Present with an unreadable version is a real state, and one worth showing:
  // pretending the client is absent would hide it from every later step.
  assert.equal(detected[0].present, true);
  assert.equal(detected[0].version, null);
  assert.equal(detected[0].versionOutput, "a build from source");
});

test("a conventional v-prefixed version is still an exact observed version", async t => {
  const context = { home: await home(t), dataHome: await home(t) };
  const detected = await detectInstallation({ adapters: [adapter("codex")],
    probe: probeFor({ codex: "v0.147.0" }), context });

  assert.equal(detected[0].version, "0.147.0");
});

test("detection asks the adapter whether ACC is already installed", async t => {
  const context = { home: await home(t), dataHome: await home(t) };
  const installed = adapter("codex", { detect: async () => ({ ok: true, changes: [],
    diagnostics: ["acc plugin published in the marketplace",
      "plugin installed in the client's cache"] }) });

  const detected = await detectInstallation({ adapters: [installed],
    probe: probeFor({ codex: "codex-cli 0.147.0" }), context });

  assert.equal(detected[0].installed, true);
  assert.deepEqual(detected[0].diagnostics.length > 0, true);
});

test("a fallback diagnostic does not mutate adapter-owned detection results", async t => {
  const context = { home: await home(t), dataHome: await home(t) };
  const adapterDiagnostics = Object.freeze(["acc plugin not registered"]);
  const durable = adapter("claude_code", {
    deliveryFallback: { diagnostic: "native capture failed; use inbox" },
    detect: async () => ({ ok: true, changes: [], diagnostics: adapterDiagnostics }),
  });

  const [detected] = await detectInstallation({ adapters: [durable],
    probe: probeFor({ claude_code: "0.147.0" }), context });

  assert.deepEqual(detected.diagnostics,
    ["acc plugin not registered", "native capture failed; use inbox"]);
  assert.deepEqual(adapterDiagnostics, ["acc plugin not registered"]);
});

test("a client older than every capture is named as an inbox downgrade", async t => {
  const context = { home: await home(t), dataHome: await home(t) };
  const nextTurn = adapter("gemini_cli", {
    capabilities: { delivery: { nextTurn: true } },
    certification: { evidence: [{ client: "gemini_cli", version: "0.37.0",
      platform: "darwin-arm64", capability: "delivery.nextTurn", result: "pass" }] },
    deliveryFallback: { diagnostic: "live delivery unavailable; acc inbox remains active" },
  });

  const later = await detectInstallation({ adapters: [nextTurn],
    probe: probeFor({ gemini_cli: "0.55.1" }), context, platform: "darwin-arm64" });
  assert.equal(later[0].capabilities.delivery.nextTurn, true,
    "a release after the capture reads it rather than losing delivery");
  assert.equal(later[0].deliveryDiagnostic,
    "live delivery unavailable; acc inbox remains active",
    "the standing fallback line stays, with nothing blamed on the version");

  const [detected] = await detectInstallation({ adapters: [nextTurn],
    probe: probeFor({ gemini_cli: "0.30.0" }), context, platform: "darwin-arm64" });

  assert.equal(detected.capabilities.delivery.nextTurn, false);
  assert.match(detected.deliveryDiagnostic, /0\.30\.0 is older than 0\.37\.0/);
  assert.match(detected.deliveryDiagnostic, /next-turn/);
  assert.match(detected.deliveryDiagnostic, /acc inbox/);
});

test("detection writes nothing at all", async t => {
  const dir = await home(t);
  const context = { home: dir, dataHome: dir };

  await detectInstallation({ adapters: [adapter("codex"), adapter("kimi")],
    probe: probeFor({ codex: "codex-cli 0.147.0" }), context });

  // A command someone runs to find out what is going on must not change it.
  assert.deepEqual(await readdir(dir), []);
});

test("an adapter whose detect throws is reported, not allowed to end the run", async t => {
  const context = { home: await home(t), dataHome: await home(t) };
  const broken = adapter("kimi", {
    detect: async () => { throw new Error("config is unreadable"); } });

  const detected = await detectInstallation({
    adapters: [adapter("codex"), broken],
    probe: probeFor({ codex: "codex-cli 0.147.0", kimi: "0.36.1" }), context });

  // One unreadable client must not hide the other three. The failure is part of
  // the report rather than the end of it.
  assert.equal(detected.length, 2);
  const kimi = detected.find(entry => entry.adapterId === "kimi");
  assert.equal(kimi.installed, false);
  assert.match(kimi.error, /config is unreadable/);
});

test("a probe that hangs cannot hold up detection forever", async t => {
  const context = { home: await home(t), dataHome: await home(t) };
  const never = () => new Promise(() => {});

  const detected = await detectInstallation({ adapters: [adapter("codex")],
    probe: never, context, probeTimeoutMs: 20 });

  assert.equal(detected[0].present, false);
  assert.match(detected[0].error ?? "", /timed out/);
});

test("the report is ordered by adapter id, so two runs can be compared", async t => {
  const context = { home: await home(t), dataHome: await home(t) };

  const detected = await detectInstallation({
    adapters: [adapter("kimi"), adapter("codex"), adapter("claude_code")],
    probe: probeFor({}), context });

  assert.deepEqual(detected.map(entry => entry.adapterId),
    ["claude_code", "codex", "kimi"]);
});

test("the version probe finds the client on the PATH detection was given", async t => {
  // Detection already read `context.env.PATH` for the native probes, and ran
  // the version probe on this process's PATH instead. A caller that passes its
  // own environment - the managed refresh does - saw the client as absent,
  // unless the same command happened to be on this process's PATH too: the
  // #213 refresh test passed on a machine with a real `codex` there and failed
  // in CI, where the only `codex` was the stub on the given PATH.
  const bin = await home(t);
  const command = "acc-detect-stub-client";
  await writeFakeClient(bin, command, { output: "stub 0.147.0" });
  const context = { home: await home(t), dataHome: await home(t),
    env: { PATH: fakePath(bin) } };

  const [entry] = await detectInstallation({ adapters: [adapter(command)], context });

  assert.equal(entry.present, true, entry.error ?? "the stub on the given PATH was not found");
  assert.equal(entry.version, "0.147.0");
});

test("a client's own command-approval state reaches the installer", async t => {
  // What the consent question and doctor read: whether the client will ask
  // before each ACC command, and what would change that.
  const commandApproval = { state: "prompts", rule: "command(/x/acc-cli.sh)",
    file: "/x/settings.json", setup: "add command(/x/acc-cli.sh)", diagnostic: "asks" };
  const context = { home: await home(t), dataHome: await home(t) };

  const [entry] = await detectInstallation({
    adapters: [adapter("agy", { detect: async () => ({ ok: true, changes: [],
      diagnostics: [], commandApproval }) })],
    probe: probeFor({ agy: "1.2.12" }), context });

  assert.deepEqual(entry.commandApproval, commandApproval);
});
