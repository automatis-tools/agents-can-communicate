import assert from "node:assert/strict";
import test from "node:test";
import { detectInstallation } from "../src/detect.mjs";

function adapter(id, inspect) {
  return { id, displayName: id, client: { command: "absent-fixture-command" }, capabilities: {},
    inspectNativeServiceSetup: inspect, detect: async () => ({ diagnostics: ["installed"] }) };
}

test("service inspection is independent of native eligibility and read-only", async () => {
  let received;
  const result = await detectInstallation({ adapters: [adapter("setup", async context => {
    received = context;
    return { state: "needed", reasonCode: "native_endpoint_unavailable", diagnostic: "Prepare service" };
  })], context: { home: "/private/fixture", env: { PATH: "" } }, platform: "fixture-platform", probe: async () => "1.0.0" });
  assert.equal(result[0].nativeDelivery.state, "unsupported");
  assert.equal(result[0].nativeServiceSetup?.state, "needed");
  assert.equal(received.platform, "fixture-platform");
});

for (const mode of ["throw", "timeout"]) test(`${mode} service probe is blocked without hiding another adapter`, async () => {
  const result = await detectInstallation({ adapters: [adapter("broken", () => {
    if (mode === "throw") throw new Error("private error");
    return new Promise(() => {});
  }), adapter("healthy", async () => ({ state: "ready", reasonCode: null, diagnostic: "Ready" }))],
  context: { env: { PATH: "" } }, probe: async () => "1.0.0", probeTimeoutMs: 10 });
  assert.equal(result[0].nativeServiceSetup?.state, "blocked");
  assert.equal(result[0].nativeServiceSetup.reasonCode,
    mode === "throw" ? "service_inspection_failed" : "service_inspection_timed_out");
  if (mode === "timeout") assert.match(result[0].nativeServiceSetup.diagnostic, /within 0\.1 s.*ACC_PROBE_TIMEOUT_MS/);
  assert.doesNotMatch(result[0].nativeServiceSetup.diagnostic, /private error/);
  assert.equal(result[1].nativeServiceSetup.state, "ready");
  assert.equal(result[1].installed, true);
});

// real clients · windows-latest failed twice with a healthy Codex: the whole
// inspection, a chain of commands, had the time of one version probe.
test("a service inspection of several probes gets the time of several", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = detectInstallation({ adapters: [adapter("slow", () => new Promise(resolve =>
    setTimeout(() => resolve({ state: "needed", reasonCode: "native_endpoint_unavailable", diagnostic: "Prepare" }),
      20_000)))], context: { env: { PATH: "" } }, probe: async () => "1.0.0" });
  for (let i = 0; i < 25; i += 1) {
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(1_000);
  }
  assert.equal((await pending)[0].nativeServiceSetup.state, "needed");
});

test("the longest probe timeout Node can hold leaves the service inspection its time", async () => {
  const result = await detectInstallation({ adapters: [adapter("slow", () => new Promise(resolve =>
    setTimeout(() => resolve({ state: "ready", reasonCode: null, diagnostic: "Ready" }), 50)))],
  context: { env: { PATH: "" } }, probe: async () => "1.0.0", probeTimeoutMs: 2 ** 31 - 1 });
  assert.equal(result[0].nativeServiceSetup.state, "ready");
});
