// Test preload (`node --import`) for an installed hook process: the hook's own
// limits run on a slow clock, while a probe it starts through execFile keeps its
// real one. A probe nothing ends then holds the hook far longer than a broken
// cap could hide, and a loaded machine cannot spend the hook's budget first.
//
// ACC_TEST_PROBE_LOG     each execFile call, one JSON line: command, timeout
// ACC_TEST_EXPIRE_PROBE  command whose first start moves the clock by
// ACC_TEST_EXPIRE_MS     this much: the hook's budget runs out while it runs
import childProcess from "node:child_process";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { promisify } from "node:util";

import { installSlowClock } from "./slow-clock.mjs";

const clock = installSlowClock({ times: Number(process.env.ACC_TEST_CLOCK_TIMES) });
const { ACC_TEST_PROBE_LOG: log, ACC_TEST_EXPIRE_PROBE: expireOn } = process.env;
const { execFile } = childProcess;
let expired = false;

const started = (file, options) => {
  const command = path.basename(file);
  appendFileSync(log, `${JSON.stringify({ command, timeout: options?.timeout ?? null })}\n`);
  if (command !== expireOn || expired) return;
  expired = true;
  setImmediate(() => clock.advance(Number(process.env.ACC_TEST_EXPIRE_MS)));
};
childProcess.execFile = (file, args, options, callback) => {
  const child = execFile(file, args, options, callback);
  started(file, options);
  return child;
};
childProcess.execFile[promisify.custom] = (file, args, options) => {
  const outcome = execFile[promisify.custom](file, args, options);
  started(file, options);
  return outcome;
};
syncBuiltinESMExports();
