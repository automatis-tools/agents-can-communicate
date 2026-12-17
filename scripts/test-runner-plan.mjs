import os from "node:os";

// The suite contains tests that deliberately create several independent ACC,
// npm, tar, and Unix-socket processes. Letting Node run one test file per CPU
// (18 on the release machine) multiplies those process races until a healthy
// writer cannot be scheduled inside its hook-safe acquisition deadline.
// Bounding only file-level concurrency preserves the concurrency inside those
// tests while keeping the release gate deterministic.
//
// Windows takes three. Two came first (2026-09-30), when the suite's temporary
// files lived on the runner's remote system disk: a flush there took 8 to 23 ms
// and four heavy files at once left a hook in another file past its five-second
// budget. CI has kept them on the local disk since (a flush in 0.2-0.5 ms), and on
// one windows-latest CPU (EPYC 7763) the suite then took 771 s at two, 618 and
// 631 s at three, 590 s at four, with no failure (2026-10-06). At four each file
// took half as long again as at two, at three a fifth longer: three keeps more
// of the hooks' margin for nearly all of the gain.
//
// A local macOS run that skips fsync (see skipsFsync) takes two thirds of the
// machine's processors, up to twelve. The races above came with every flush a
// 4 ms F_FULLFSYNC queued on one disk: on an 18-core Mac with them skipped the
// suite took 124 s at six and 103 s at twelve, every test passing (2026-10-06).
// A run that keeps its flushes stays at four.
export function fileConcurrency(platform = process.platform,
  { cpus = os.availableParallelism(), fsyncSkipped = false, limit } = {}) {
  const ceiling = platform === "win32" ? 3 : !fsyncSkipped ? 4
    : Math.max(4, Math.min(12, Math.floor(cpus * 2 / 3)));
  if (limit === undefined) return ceiling;
  const requested = Number(limit);
  if (!Number.isSafeInteger(requested) || requested < 1) {
    throw new Error("ACC_TEST_FILE_CONCURRENCY must be a positive integer");
  }
  // Busy development machines can reduce file pressure. The races inside
  // each test remain unchanged, and an override cannot raise the proven cap.
  return Math.min(ceiling, requested);
}

// Local macOS runs only. CI sets CI and keeps every flush on every platform;
// ACC_TEST_REAL_FSYNC=1 keeps them locally. See scripts/test-skip-fsync.mjs.
export const skipsFsync = ({ platform = process.platform, env = process.env } = {}) =>
  platform === "darwin" && !env.CI && env.ACC_TEST_REAL_FSYNC !== "1";

export const SKIP_FSYNC_PRELOAD = new URL("./test-skip-fsync.mjs", import.meta.url).href;
export const FILE_WATCHDOG_PRELOAD = new URL("./test-file-watchdog.mjs", import.meta.url).href;
export const TIMING_REPORTER = new URL("./test-timing-reporter.mjs", import.meta.url).href;
export const PROGRESS_REPORTER = new URL("./test-progress-reporter.mjs", import.meta.url).href;
// Both limits end a hang; neither measures speed. A developer's machine can run
// several suites at once, where a healthy file needed 595 s (2026-12-16). CI has a
// machine of its own for each job, and names shorter limits.
const TEST_LIMIT_MS = 900_000;
const FILE_LIMIT_MS = 1_800_000;
export function testFileTimeout(env = process.env) {
  const timeout = Number(env.ACC_TEST_FILE_TIMEOUT_MS ?? FILE_LIMIT_MS);
  if (!Number.isSafeInteger(timeout) || timeout < 1) throw new Error("ACC_TEST_FILE_TIMEOUT_MS must be a positive integer");
  return timeout;
}

// The environment the suite's processes start with: the preload rides in
// NODE_OPTIONS, so every node process a test starts inherits it with the rest.
export function testEnvironment(env = process.env, { platform = process.platform } = {}) {
  // Install fixtures supply their own HOME. These overrides take precedence
  // over it and otherwise send their writes into the invoking agent's setup.
  env = { ...env };
  delete env.CODEX_HOME;
  delete env.AGENTS_HOME;
  // The runner's own diagnostic destinations. A test that starts a nested
  // runner would otherwise write, and then delete, the outer run's streamed
  // timings (#408: every CI job that ran such a test lost all its records).
  delete env.ACC_TEST_TIMINGS;
  delete env.ACC_GATE_DIAGNOSTIC;
  if (!skipsFsync({ platform, env })) return { ...env };
  const preload = `--import=${SKIP_FSYNC_PRELOAD}`;
  const options = env.NODE_OPTIONS ?? "";
  return { ...env, NODE_OPTIONS: options.includes(preload) ? options : `${options} ${preload}`.trim() };
}

const concurrencyFor = env => fileConcurrency(process.platform, {
  fsyncSkipped: skipsFsync({ env }), limit: env.ACC_TEST_FILE_CONCURRENCY });
export const TEST_FILE_CONCURRENCY = concurrencyFor(process.env);

// CI sets ACC_TEST_TIMEOUT_MS so that one hung test fails with its name instead
// of holding the whole job until the runner's own limit.
const perTestTimeout = env => {
  const value = Number(env.ACC_TEST_TIMEOUT_MS ?? TEST_LIMIT_MS);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error("ACC_TEST_TIMEOUT_MS must be a positive integer");
  return [`--test-timeout=${value}`];
};

// ACC_TEST_FORCE_EXIT ends a file's process once its tests are done, so a child
// process a failed test left behind cannot hold a concurrency slot for good.
const forceExit = env => (env.ACC_TEST_FORCE_EXIT === "1" ? ["--test-force-exit"] : []);

export const nodeTestArguments = (files, { timings, env = process.env } = {}) => [
  "--test",
  `--test-concurrency=${concurrencyFor(env)}`,
  ...perTestTimeout(env),
  ...forceExit(env),
  `--import=${FILE_WATCHDOG_PRELOAD}`,
  ...(timings === undefined ? [] : ["--test-reporter=spec", "--test-reporter-destination=stdout",
    `--test-reporter=${TIMING_REPORTER}`, `--test-reporter-destination=${timings}`,
    ...(env.ACC_TEST_PROGRESS === "1"
      ? [`--test-reporter=${PROGRESS_REPORTER}`, "--test-reporter-destination=stdout"] : [])]),
  ...files,
];

// Windows caps a command line at 32,767 characters, and 345 absolute test paths
// passed it on windows-latest: the suite failed to start at all. The runner
// passes repository-relative paths and splits them into batches that stay under
// this limit, with room left for the interpreter path and quoting.
export const COMMAND_LINE_LIMIT = 30_000;

// What Windows sees: each word quoted when needed, words joined by a space.
export const commandLineLength = argv =>
  argv.reduce((total, word) => total + String(word).length + 3, 0);

export function testBatches(files, { limit = COMMAND_LINE_LIMIT, interpreter = process.execPath,
  testOptions = {} } = {}) {
  const head = commandLineLength([interpreter, ...nodeTestArguments([], testOptions)]);
  const batches = [];
  let batch = [];
  let length = head;
  for (const file of files) {
    const cost = commandLineLength([file]);
    if (batch.length > 0 && length + cost > limit) {
      batches.push(batch);
      batch = [];
      length = head;
    }
    batch.push(file);
    length += cost;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}
