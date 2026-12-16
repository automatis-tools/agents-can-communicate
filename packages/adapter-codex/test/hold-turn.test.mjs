import assert from "node:assert/strict";
import test from "node:test";

import { createCodexAdapter } from "../src/adapter.mjs";

test("a held turn is the Stop hook's block decision, and never an exit code", () => {
  const held = createCodexAdapter().holdTurnOutcome({ reason: "merge first" });
  assert.deepEqual(JSON.parse(held.stdout), { decision: "block", reason: "merge first" });
  assert.deepEqual([held.stderr, held.exitCode], ["", 0]);
});
