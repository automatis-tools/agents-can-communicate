// Test preload (`node --import`) for an installed hook process: the hook's own
// limits run on a slow clock, and so do the limits of the probes it starts through
// execFile, so a loaded machine cannot spend them. A held probe alone keeps its real
// limit: one that nothing ends then holds the hook far longer than a broken cap
// could hide.
//
// A worker thread inherits --import. Its clock goes on from the time of the thread
// that started it: the two compare deadlines. A preload that imports this one gets
// the clock of its own thread, to move it.
//
// ACC_TEST_CLOCK_TIMES   how many times slower the hook's clock runs
// ACC_TEST_PROBE_LOG     one JSON line for each execFile call: command, args, pid
//                        and the limit it was given, null when it was given none
// ACC_TEST_HELD_PROBE    command whose start is held until the process it started
// ACC_TEST_PROBE_READY   has written its pid to this file
// ACC_TEST_EXPIRE_MS     moves the clock by this much once the first held probe is
//                        ready: the hook's budget runs out while that probe runs
import childProcess from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import workerThreads from "node:worker_threads";

import { installSlowClock } from "./slow-clock.mjs";

const { ACC_TEST_CLOCK_TIMES: times, ACC_TEST_PROBE_LOG: log, ACC_TEST_HELD_PROBE: held,
  ACC_TEST_PROBE_READY: readyFile, ACC_TEST_EXPIRE_MS: expireMs } = process.env;
// A hook fails open: a setting that does nothing would go unnoticed later.
if ((held === undefined) !== (readyFile === undefined) || (expireMs !== undefined && held === undefined)) {
  throw new Error("ACC_TEST_HELD_PROBE needs ACC_TEST_PROBE_READY, and ACC_TEST_EXPIRE_MS needs both");
}
const STARTS_AT = "acc-test-clock-starts-at";
export const clock = installSlowClock({ times: times === undefined ? undefined : Number(times),
  ...(workerThreads.isMainThread ? {} : { startAt: workerThreads.getEnvironmentData(STARTS_AT) }) });
const { Worker } = workerThreads;
workerThreads.Worker = class extends Worker {
  constructor(...args) {
    workerThreads.setEnvironmentData(STARTS_AT, Date.now());
    super(...args);
  }
};
const { execFile } = childProcess;
// Only a probe that never gets ready waits this long; its test then finds no
// readiness, and the hook process does not outlive a test that was stopped.
const READY_WITHIN_MS = 200_000;

function isReady(pid) {
  try {
    return readFileSync(readyFile, "utf8").split("\n").includes(String(pid));
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

// Holds the whole process. Node has already started the cap's own timer, so a cap
// that passed meanwhile fires as soon as this returns: on a probe that is ready.
function holdUntilReady(pid) {
  const asleep = new Int32Array(new SharedArrayBuffer(4));
  const until = process.hrtime.bigint() + BigInt(READY_WITHIN_MS) * 1_000_000n;
  while (!isReady(pid) && process.hrtime.bigint() < until) Atomics.wait(asleep, 0, 0, 10);
}

// A .cmd runs through cmd.exe with no limit among its options: runExecutable
// starts a timer of its own for it, before it gives way to anything else.
let unlimited = null;
const startTimer = globalThis.setTimeout;
globalThis.setTimeout = (callback, ms, ...args) => {
  if (unlimited !== null) unlimited.timeout = ms;
  unlimited = null;
  return startTimer(callback, ms, ...args);
};

let expired = false;
function started(file, args, options, child) {
  const probe = { command: path.basename(file), args, pid: child?.pid ?? null,
    timeout: options?.timeout ?? null };
  if (probe.command === held && probe.pid !== null) {
    holdUntilReady(probe.pid);
    // Nothing here can wait for it: a failure is an unhandled rejection, which
    // ends the process with an error.
    if (expireMs !== undefined && !expired) setImmediate(() => clock.advance(Number(expireMs)));
    expired = true;
  }
  if (probe.timeout === null) unlimited = probe;
  queueMicrotask(() => {
    if (unlimited === probe) unlimited = null;
    if (log !== undefined) appendFileSync(log, `${JSON.stringify(probe)}\n`);
  });
}
const onThisClock = (file, options) => (options?.timeout > 0 && path.basename(file) !== held
  ? { ...options, timeout: Math.min(options.timeout * clock.times, 2 ** 31 - 1) } : options);
childProcess.execFile = (file, args, options, callback) => {
  const child = execFile(file, args, onThisClock(file, options), callback);
  started(file, args, options, child);
  return child;
};
childProcess.execFile[promisify.custom] = (file, args, options) => {
  const outcome = execFile[promisify.custom](file, args, onThisClock(file, options));
  started(file, args, options, outcome.child);
  return outcome;
};
syncBuiltinESMExports();
