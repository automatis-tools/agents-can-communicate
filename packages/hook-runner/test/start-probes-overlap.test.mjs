import assert from "node:assert/strict";
import { access, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { runHook } from "../src/runner.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

// No case here is about the hook's budget, so a loaded machine must not spend it:
// a hook past its budget fails open, and the case would fail on machine speed.
const UNHURRIED = { budgetMs: 30_000 };

// A session start asks the client for its version and reads the process table
// to find the client's pid. Neither needs the other. On Windows the first starts
// the client (`--version` through PATHEXT) and the second starts PowerShell, and
// one after the other they took most of the hook's five seconds on a loaded
// windows-latest runner, leaving too little for the session's own writes.
test("a session start reads the process table while the client reports its version", async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-start-probes-")));
  const dataHome = await realpath(await mkdtemp(path.join(tmpdir(), "acc-start-probes-data-")));
  t.after(() => Promise.all([removeFixture(root),
    removeFixture(dataHome)]));
  let tableStarted;
  const table = new Promise(resolve => { tableStarted = resolve; });
  const seen = {};
  const adapter = {
    id: "fixture",
    client: { command: "fixture" },
    capabilities: {},
    normalizeHook: payload => payload,
    injectOutcome: context => ({ stdout: context, stderr: "", exitCode: 0 }),
    renderContext: () => "",
  };

  const result = await runHook({ includeSessions: true,
    adapterId: adapter.id,
    adapters: { [adapter.id]: adapter },
    dataHome,
    payload: { kind: "sessionStart", sessionId: "overlap", cwd: root, targets: [] },
    ...UNHURRIED,
    probeClientVersion: async () => {
      seen.versionStarted = true;
      let timer;
      try {
        await Promise.race([table, new Promise((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error("process table waited for version")), 250);
        })]);
        return "1.0.0";
      } finally {
        clearTimeout(timer);
        seen.versionSawTable = seen.tableStarted === true;
      }
    },
    readProcessTable: async () => {
      seen.tableStarted = true;
      tableStarted();
      return new Map();
    },
  });

  assert.equal(result.failed, undefined, result.reason);
  assert.equal(result.sessions.length, 1);
  assert.equal(seen.versionSawTable, true,
    `the process table waited for the version probe: ${JSON.stringify(seen)}`);
});

// The process table does not depend on the store, and on Windows it is the one
// part of a session start that starts another program. It is read from the
// moment the event is known, while the store opens, rather than after.
test("a session start begins reading the process table before it opens the store", async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-start-table-")));
  const dataHome = await realpath(await mkdtemp(path.join(tmpdir(), "acc-start-table-data-")));
  t.after(() => Promise.all([removeFixture(root),
    removeFixture(dataHome)]));
  let storeExisted = null;
  const adapter = {
    id: "fixture",
    client: { command: "fixture" },
    capabilities: {},
    normalizeHook: payload => payload,
    injectOutcome: context => ({ stdout: context, stderr: "", exitCode: 0 }),
    renderContext: () => "",
  };

  const result = await runHook({ includeSessions: true,
    adapterId: adapter.id,
    adapters: { [adapter.id]: adapter },
    dataHome,
    payload: { kind: "sessionStart", sessionId: "early-table", cwd: root, targets: [] },
    ...UNHURRIED,
    probeClientVersion: async () => "1.0.0",
    readProcessTable: async () => {
      storeExisted = await access(path.join(dataHome, "acc")).then(() => true, () => false);
      return new Map();
    },
  });

  assert.equal(result.failed, undefined, result.reason);
  assert.equal(storeExisted, false, "the process table waited for the store to open");
});
