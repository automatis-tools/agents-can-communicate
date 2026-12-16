// A clock on which this process's own limits last many times longer.
//
// Production code bounds its work with limits a test cannot pass in: 750 ms for
// a native handshake, 2.5 s for the store lock, 1.5 s for a diagnostic. A test
// that is not about such a limit still fails when a loaded machine spends it.
// Here Date.now, performance.now and the global setTimeout all run `times` slower,
// so every limit keeps its place relative to the others and real work fits well
// inside each. A test that IS about a limit moves the clock over it itself with
// `advance`, instead of waiting for it.
//
// Not slowed: `new Date()`, the timers node:child_process and node:net keep
// inside Node, and other processes and worker threads.
export function installSlowClock({ times = 40, aheadMs = 0 } = {}) {
  const real = { now: Date.now, setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout, monotonic: performance.now.bind(performance) };
  const wallStart = real.now() + aheadMs;
  const monotonicStart = real.monotonic();
  // The handle a caller holds is a real timer on the slow schedule. An advance
  // brings a timer nearer than that, so it adds an earlier `shortcut` beside it.
  const pending = new Map();
  const watchers = [];
  let advanced = 0;
  const elapsed = () => (real.monotonic() - monotonicStart) / times + advanced;
  const realDelay = ms => Math.min(Math.max(0, ms) * times, 2 ** 31 - 1);

  const earliest = () => {
    let first;
    for (const entry of pending.values()) if (first === undefined || entry.due < first.due) first = entry;
    return first;
  };
  const forget = handle => {
    real.clearTimeout(pending.get(handle)?.shortcut);
    pending.delete(handle);
    real.clearTimeout(handle);
  };
  // A callback never sees a time before its own.
  const run = entry => {
    forget(entry.handle);
    advanced += Math.max(0, entry.due - elapsed());
    entry.callback();
  };

  Date.now = () => Math.floor(wallStart + elapsed());
  performance.now = () => monotonicStart + elapsed();
  globalThis.setTimeout = (callback, ms, ...args) => {
    // As Node does: anything below a millisecond, or no number, is one.
    const delay = ms >= 1 ? Number(ms) : 1;
    const entry = { due: elapsed() + delay, callback: () => callback(...args) };
    entry.handle = real.setTimeout(run, realDelay(delay), entry);
    pending.set(entry.handle, entry);
    for (const notify of watchers.splice(0)) notify();
    return entry.handle;
  };
  globalThis.clearTimeout = forget;

  return {
    /**
     * Moves the clock, and runs every timer that falls due on the way, in its
     * order and at its time, with those a callback starts meanwhile. A timer still
     * ahead then has only the rest of its delay to wait.
     */
    advance(ms) {
      const target = elapsed() + ms;
      for (let next = earliest(); next !== undefined && next.due <= target; next = earliest()) run(next);
      advanced += Math.max(0, target - elapsed());
      for (const entry of pending.values()) {
        real.clearTimeout(entry.shortcut);
        // Never what keeps the process alive: that is for the caller's handle.
        entry.shortcut = real.setTimeout(run, realDelay(entry.due - elapsed()), entry).unref();
      }
    },
    /** Resolves when the code under test next starts a timer. */
    nextTimer: () => new Promise(resolve => { watchers.push(resolve); }),
    restore() {
      Date.now = real.now;
      delete performance.now;
      globalThis.setTimeout = real.setTimeout;
      globalThis.clearTimeout = real.clearTimeout;
      // A handle is a real timer, which the real clearTimeout still clears.
      for (const entry of pending.values()) real.clearTimeout(entry.shortcut);
    },
  };
}

/**
 * The slow clock for the rest of one test. `aheadMs` starts it ahead of the real
 * one, for a limit a worker thread checks against its own, real clock.
 */
export function slowClock(t, options) {
  const clock = installSlowClock(options);
  t.after(clock.restore);
  return clock;
}
