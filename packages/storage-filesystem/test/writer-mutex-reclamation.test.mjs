import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { EXIT } from "@agents-can-communicate/protocol";

import { storePaths } from "../src/index.mjs";
import { withWriterMutex } from "../src/writer-mutex.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

const WORKER_FLAG = "--writer-reclaim-worker";
const DEAD_PID = 2_147_483_647;
const CONTENDERS = 8;
const workerMode = process.argv.includes(WORKER_FLAG);
const delay = duration => new Promise(resolve => { setTimeout(resolve, duration); });
const sleeper = new Int32Array(new SharedArrayBuffer(4));

if (workerMode) await runWorker();
else test("an ownerless writer lock left during publication is claimed", async t => {
  const { root, paths } = await ownerlessLock(t);
  let ran = false;
  const outcome = await withWriterMutex(paths, {
    root,
    clock: { now: () => new Date().toISOString() },
    attempts: 3,
    waitMs: 1,
  }, async () => {
    ran = true;
    return "written";
  }).then(value => ({ value, error: null }), error => ({ value: null, error }));

  assert.equal(ran, true, JSON.stringify({ ran, code: outcome.error?.code,
    message: outcome.error?.message, locks: await readdir(paths.locks) }));
  assert.equal(outcome.value, "written");
  assert.deepEqual(await readdir(paths.locks), []);
});

if (!workerMode) test("concurrent owner publication elects one live writer", async t => {
  const { root, paths } = await ownerlessLock(t);
  let active = 0;
  let maximum = 0;

  await Promise.all(Array.from({ length: 8 }, () => withWriterMutex(paths, {
    root,
    clock: { now: () => new Date().toISOString() },
    pidIsAlive: () => true,
    attempts: 10_000,
    waitMs: 1,
  }, async () => {
    active += 1;
    maximum = Math.max(maximum, active);
    await delay(10);
    active -= 1;
  })));

  assert.equal(maximum, 1);
});

if (!workerMode) test("a delayed legacy owner publication cannot overwrite its successor",
  async t => {
    const { root, paths, directory } = await ownerlessLock(t);
    let entered;
    let release;
    const inside = new Promise(resolve => { entered = resolve; });
    const held = new Promise(resolve => { release = resolve; });
    const successor = withWriterMutex(paths, {
      root,
      clock: { now: () => new Date().toISOString() },
      uuid: () => "successor-token",
      attempts: 10_000,
      waitMs: 1,
    }, async () => {
      entered();
      await held;
    });

    await inside;
    try {
      await assert.rejects(writeFile(path.join(directory, "owner.json"), JSON.stringify({
        pid: process.pid,
        token: "delayed-legacy-token",
        acquiredAt: new Date().toISOString(),
      }), { flag: "wx" }), error => error.code === "EEXIST");
    } finally {
      release();
    }
    await successor;
    assert.deepEqual(await readdir(paths.locks), []);
  });

if (!workerMode) test("candidate cleanup survives timeout and operation errors", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "acc-candidate-cleanup-"));
  t.after(() => removeFixture(root));
  const paths = storePaths(root);
  await mkdir(paths.locks, { recursive: true });

  await assert.rejects(withWriterMutex(paths, {
    root,
    clock: { now: () => new Date().toISOString() },
    acquireTimeoutMs: 0,
  }, async () => {}), error => error.code === EXIT.CONFLICT);
  assert.deepEqual(await readdir(paths.locks), []);

  const failure = new Error("operation failed");
  await assert.rejects(withWriterMutex(paths, {
    root,
    clock: { now: () => new Date().toISOString() },
  }, async () => { throw failure; }), error => error === failure);
  assert.deepEqual(await readdir(paths.locks), []);
});

if (!workerMode) test("concurrent stale-lock reclaimers never overlap writer operations", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "acc-reclaim-"));
  t.after(() => removeFixture(root));
  const paths = storePaths(root);
  await mkdir(paths.locks, { recursive: true });
  await mkdir(paths.tmp, { recursive: true });
  const critical = path.join(root, "critical");
  await mkdir(critical);

  let observedMax = 0;
  for (let round = 0; round < 4; round += 1) {
    const directory = path.join(paths.locks, "writer.lock");
    await mkdir(directory);
    await writeFile(path.join(directory, "owner.json"), JSON.stringify({
      pid: DEAD_PID,
      token: `dead-owner-${round}`,
      acquiredAt: new Date().toISOString(),
    }));
    await mkdir(path.join(root, `barrier-${round}`));

    observedMax = Math.max(observedMax, await contend(root, round, t));
  }

  assert.equal(observedMax, 1,
    `stale-lock reclaimers overlapped ${observedMax} writer operations`);
});

async function ownerlessLock(t) {
  const root = await mkdtemp(path.join(tmpdir(), "acc-ownerless-"));
  t.after(() => removeFixture(root));
  const paths = storePaths(root);
  await mkdir(paths.locks, { recursive: true });
  await mkdir(paths.tmp, { recursive: true });
  const directory = path.join(paths.locks, "writer.lock");
  await mkdir(directory);
  return { root, paths, directory };
}

async function contend(root, round, t) {
  let maximum = 0;
  const workers = Array.from({ length: CONTENDERS }, () => fork(fileURLToPath(import.meta.url),
    [WORKER_FLAG], {
      env: { ...process.env, ACC_RECLAIM_ROOT: root, ACC_RECLAIM_ROUND: String(round) },
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    }));
  t.after(() => workers.forEach(worker => { if (!worker.killed) worker.kill(); }));

  const ready = workers.map(worker => new Promise((resolve, reject) => {
    worker.on("message", message => {
      if (message?.type === "ready") resolve();
      if (message?.type === "count") maximum = Math.max(maximum, message.value);
    });
    worker.once("error", reject);
  }));
  const exited = workers.map(worker => new Promise((resolve, reject) => {
    let stderr = "";
    worker.stderr.setEncoding("utf8");
    worker.stderr.on("data", chunk => { stderr += chunk; });
    worker.once("exit", code => code === 0 ? resolve() : reject(
      new Error(`reclaim worker exited ${code}: ${stderr}`)));
  }));
  await Promise.all(ready);
  workers.forEach(worker => worker.send({ type: "start" }));
  await Promise.all(exited);
  return maximum;
}

async function runWorker() {
  const root = process.env.ACC_RECLAIM_ROOT;
  const paths = storePaths(root);
  const critical = path.join(root, "critical");
  const barrier = path.join(root, `barrier-${process.env.ACC_RECLAIM_ROUND}`);
  let joinedBarrier = false;
  process.send?.({ type: "ready" });
  await new Promise(resolve => process.once("message", resolve));

  for (let retry = 0; retry < 20; retry += 1) {
    try {
      await withWriterMutex(paths, {
        root,
        clock: { now: () => new Date().toISOString() },
        pidIsAlive: pid => {
          if (pid !== DEAD_PID) return true;
          if (!joinedBarrier) {
            joinedBarrier = true;
            writeFileSync(path.join(barrier, String(process.pid)), "ready\n");
            while (readdirSync(barrier).length < CONTENDERS) {
              Atomics.wait(sleeper, 0, 0, 5);
            }
          }
          return false;
        },
        attempts: 10_000,
        waitMs: 1,
        acquireTimeoutMs: 8_000,
      }, async () => {
        const marker = path.join(critical, String(process.pid));
        await writeFile(marker, "inside\n");
        await delay(20);
        process.send?.({ type: "count", value: (await readdir(critical)).length });
        await delay(40);
        await rm(marker);
      });
      return;
    } catch (error) {
      if (error.code !== EXIT.CONFLICT || retry === 19) throw error;
      await delay(2);
    }
  }
}

// Windows refuses to rename a directory while a file inside it is open, and
// every waiting writer opens the lock's owner.json to see who holds it. Eight
// writers polling one lock on windows-latest held its release back until one of
// them gave up at the acquire timeout. `rename` below refuses the move the way
// Windows does whenever a reader could be inside.
if (!workerMode) test("windows: a reader inside the lock cannot hold its release back", async t => {
  const { root, paths, directory } = await ownerlessLock(t);
  const { rename, rm: remove } = await import("node:fs/promises");
  await remove(directory, { recursive: true });
  const refusingDirectoryMoves = async (from, to) => {
    if (from === directory) {
      throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}' -> '${to}'`),
        { code: "EPERM", syscall: "rename" });
    }
    return rename(from, to);
  };
  const write = () => withWriterMutex(paths, {
    root,
    clock: { now: () => new Date().toISOString() },
    platform: "win32",
    rename: refusingDirectoryMoves,
    acquireTimeoutMs: 1_000,
    waitMs: 1,
  }, async () => "written");

  const started = Date.now();
  assert.equal(await write(), "written");
  assert.equal(await write(), "written");
  assert.ok(Date.now() - started < 1_000, "a release waited on the directory move");
  assert.deepEqual(await readdir(paths.locks), []);
});

// Reclaiming a dead owner moves the lock directory, which Windows refuses while
// any waiting writer has the owner record open. The move was retried for two
// seconds of its own, past the acquire deadline, and then surfaced a raw EPERM.
if (!workerMode) test("windows: a reclaim the readers hold back ends at the acquire deadline, as a conflict", async t => {
  const { root, paths, directory } = await ownerlessLock(t);
  await writeFile(path.join(directory, "owner.json"),
    JSON.stringify({ pid: DEAD_PID, token: "dead", acquiredAt: new Date().toISOString() }));
  const { rename } = await import("node:fs/promises");
  const refusingDirectoryMoves = async (from, to) => {
    if (from === directory) {
      throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}'`),
        { code: "EPERM", syscall: "rename" });
    }
    return rename(from, to);
  };
  const started = Date.now();
  const outcome = await withWriterMutex(paths, {
    root, clock: { now: () => new Date().toISOString() }, platform: "win32",
    rename: refusingDirectoryMoves, pidIsAlive: () => false, acquireTimeoutMs: 400, waitMs: 5,
  }, async () => "written").then(() => null, error => error);

  assert.equal(outcome?.code, EXIT.CONFLICT, `${outcome?.code}: ${outcome?.message}`);
  assert.ok(Date.now() - started < 1_500, `the reclaim held the writer ${Date.now() - started} ms`);
});
