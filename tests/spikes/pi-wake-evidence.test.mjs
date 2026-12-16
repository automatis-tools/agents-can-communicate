import assert from "node:assert/strict";
import test from "node:test";

import { PI_WAKE_PRODUCT_CASES, assertPiWakeRunEvidence, scenarioPasses }
  from "../../scripts/e2e/pi-wake-evidence.mjs";

const AT = "2026-10-30T18:00:00.000Z";
const messageId = "message_test";
const scenarios = Object.entries(PI_WAKE_PRODUCT_CASES).map(([caseId, definition]) => ({
  caseId, outcome: "passed", startedAt: AT, finishedAt: AT, messageId,
  observations: Object.entries(definition.requires).map(([kind, outcome]) => ({ kind, outcome, at: AT })) }));
const run = { schemaVersion: 1, source: "real-client-capture", client: "pi", phase: "product",
  clientVersion: "1.8.0", platform: "darwin-arm64", packageSha256: "a".repeat(64),
  startedAt: AT, finishedAt: AT, scenarioCount: 7, passedCount: 7, failedCount: 0,
  cleanup: { attempted: true, outcome: "passed", ownedProcesses: "stopped", temporaryState: "removed" },
  scenarios };

test("all seven installed-product branches are required", () => {
  assert.deepEqual(scenarioPasses("C01", scenarios[0].observations), true);
  assert.deepEqual(scenarioPasses("C01", scenarios[0].observations.slice(1)), false);
  assert.doesNotThrow(() => assertPiWakeRunEvidence(run));
  assert.throws(() => assertPiWakeRunEvidence({ ...run, scenarios: scenarios.slice(1) }), /requires case C01/);
});

test("evidence rejects false passes, foreign fields, and transcript-shaped additions", () => {
  const falsePass = { ...scenarios[0], observations: scenarios[0].observations.slice(1) };
  assert.throws(() => assertPiWakeRunEvidence({ ...run, scenarios: [falsePass, ...scenarios.slice(1)] }),
    /outcome does not match/);
  assert.throws(() => assertPiWakeRunEvidence({ ...run, transcript: "private" }), /unknown field/);
  assert.throws(() => assertPiWakeRunEvidence({ ...run,
    scenarios: [{ ...scenarios[0], body: "private" }, ...scenarios.slice(1)] }), /unknown field/);
  assert.throws(() => assertPiWakeRunEvidence({ ...run,
    scenarios: [{ ...scenarios[0], observations: [...scenarios[0].observations,
      { kind: "body", outcome: "raw transcript", at: AT }] }, ...scenarios.slice(1)] }), /closed kind/);
});

test("cleanup and package identity cannot be omitted", () => {
  assert.throws(() => assertPiWakeRunEvidence({ ...run, packageSha256: "unknown" }), /SHA-256/);
  assert.throws(() => assertPiWakeRunEvidence({ ...run,
    cleanup: { ...run.cleanup, temporaryState: "kept" } }), /removed/);
});
