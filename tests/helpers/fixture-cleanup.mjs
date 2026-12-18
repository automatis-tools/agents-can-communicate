// Cleanup that removes a fixture directory after what ran inside it has stopped.
//
// node:test runs a test's after hooks in the order they were registered. A
// fixture registers its directory's removal before the test starts anything in
// that directory, so with plain `t.after` the directory goes first and a server
// the test started there is closed afterwards. POSIX allows that. Windows does
// not: a directory that is a live process's working directory, or that holds a
// file a process has open, cannot be removed (EBUSY), and the test fails in its
// cleanup although every assertion passed.
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { rm } from "node:fs/promises";

/** Register before directory cleanup. Optional diagnostic workers can still
 * write after an in-process offer returns, so keep their fixtures until exit. */
export function waitForWorkers(t) {
  const active = new Map();
  const track = worker => active.set(worker, new Promise(resolve => {
    worker.once("exit", () => { active.delete(worker); resolve(); });
  }));
  process.on("worker", track);
  t.after(async () => {
    try {
      // Worker construction queues its process event. Keep listening while
      // draining, including writers started by another writer finishing.
      do {
        await new Promise(resolve => setImmediate(resolve));
        for (const worker of active.keys()) worker.ref();
        await Promise.all(active.values());
        await new Promise(resolve => setImmediate(resolve));
      } while (active.size > 0);
    } finally {
      process.off("worker", track);
    }
  });
}

/**
 * Notes every process this one starts from here on, also those a tested module starts
 * and does not wait for. The returned function resolves when all of them have ended, and
 * notes no more: call it in the cleanup that stops the module and removes the directory.
 */
export function startedProcesses() {
  const running = new Map();
  // `close` comes after the process ended and its pipes closed, also after a failed start. An
  // `error` alone can be a signal sent to a process that is still running.
  const note = ({ process: child }) => running.set(child, new Promise(resolve => {
    child.once("close", () => { running.delete(child); resolve(); });
  }));
  subscribe("child_process", note);
  return async () => {
    try {
      while (running.size > 0) {
        for (const child of running.keys()) child.ref();
        await Promise.all(running.values());
      }
    } finally { unsubscribe("child_process", note); }
  };
}

/**
 * A cleanup stack for `t`: each deferred function runs after the test, newest
 * first, the reverse of the order the resources were acquired. Every function
 * runs even when an earlier one fails; the first failure is reported.
 */
export function cleanupStack(t) {
  const stack = [];
  t.after(async () => {
    let failure = null;
    while (stack.length > 0) {
      try { await stack.pop()(); } catch (error) { failure ??= error; }
    }
    if (failure !== null) throw failure;
  });
  return fn => { stack.push(fn); };
}

/**
 * Removes a fixture directory. A process that has just exited can keep its hold
 * on Windows for a moment longer, and a detached worker ACC starts is designed
 * to outlive the command that started it, so there removal is retried. POSIX
 * removal is not retried: a failure there is a real race and must stay visible.
 */
export function removeFixture(directory) {
  return rm(directory, { recursive: true, force: true,
    ...(process.platform === "win32" ? { maxRetries: 10, retryDelay: 100 } : {}) });
}
