// A clock on which this process's own limits last many times longer.
//
// Production code bounds its work with limits a test cannot pass in: 750 ms for
// a native handshake, 2.5 s for the store lock, 1.5 s for a diagnostic. A test
// that is not about such a limit still fails when a loaded machine spends it.
// Here Date.now, performance.now and the global timers all run `times` slower,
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
  const pending = new Map();
  let advanced = 0;
  const watchers = [];
  const elapsed = () => (real.monotonic() - monotonicStart) / times + advanced;

  Date.now = () => Math.floor(wallStart + elapsed());
  performance.now = () => monotonicStart + elapsed();
  globalThis.setTimeout = (callback, ms = 0, ...args) => {
    const fire = () => { pending.delete(timer); callback(...args); };
    const timer = real.setTimeout(fire, ms * times);
    pending.set(timer, { due: elapsed() + ms, fire });
    for (const notify of watchers.splice(0)) notify();
    return timer;
  };
  globalThis.clearTimeout = timer => {
    pending.delete(timer);
    real.clearTimeout(timer);
  };

  return {
    /** Moves the clock, and runs every timer that falls due, in its order. */
    advance(ms) {
      advanced += ms;
      const due = [...pending].filter(([, entry]) => entry.due <= elapsed())
        .sort(([, left], [, right]) => left.due - right.due);
      for (const [timer, { fire }] of due) {
        if (!pending.has(timer)) continue;
        real.clearTimeout(timer);
        fire();
      }
    },
    /** Resolves when the code under test next starts a timer. */
    nextTimer: () => new Promise(resolve => { watchers.push(resolve); }),
    restore() {
      Date.now = real.now;
      delete performance.now;
      globalThis.setTimeout = real.setTimeout;
      globalThis.clearTimeout = real.clearTimeout;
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
