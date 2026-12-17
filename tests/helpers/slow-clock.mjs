// A clock on which this process's own limits last many times longer.
//
// Production code bounds its work with limits a test cannot pass in: 750 ms for
// a native handshake, 2.5 s for the store lock, 1.5 s for a diagnostic. A test
// that is not about such a limit still fails when a loaded machine spends it.
// Here Date.now, performance.now, the global setTimeout and AbortSignal.timeout all
// run `times` slower, so every limit keeps its place relative to the others and real
// work fits well inside each. A test that IS about a limit moves the clock over it
// itself with `advance`, instead of waiting for it.
//
// Not slowed: `new Date()`, setInterval, timers imported from node:timers, those
// node:child_process and node:net keep inside Node, and other processes and worker
// threads. So this clock falls behind those, by nearly a second in each: where a time
// of one is compared with the other, start this one `AHEAD_MS` ahead, which is more
// than a test may take.
import { setImmediate as settle } from "node:timers/promises";

// The clock that holds the patches. One that was restored has no more say.
let active = null;

export const AHEAD_MS = 600_000;

/** `node --import` this to give a process of its own, such as a hook, the clock. */
export const SLOW_HOOK_CLOCK = new URL("./slow-hook-clock.mjs", import.meta.url).href;

/** For every Node process started with this environment: the command stays as installed. */
export const onSlowHookClock = env => ({ ...env,
  NODE_OPTIONS: `${env.NODE_OPTIONS ?? ""} --import=${SLOW_HOOK_CLOCK}`.trim() });

const atLeast = (least, name, value) => {
  if (typeof value !== "number" || !(value >= least)) throw new RangeError(`${name} is ${value}`);
};

export function installSlowClock(options = {}) {
  const { times = 40, aheadMs = 0 } = options;
  // A clock that goes on from another one says so: no time to go on from is an error.
  const startAt = Object.hasOwn(options, "startAt") ? options.startAt : Date.now() + aheadMs;
  atLeast(1, "times", times);
  atLeast(0, "aheadMs", aheadMs);
  atLeast(0, "startAt", startAt);
  // A second clock would run on the first, and could put it back on restore.
  if (active !== null) throw new Error("this process already has a slow clock");
  const self = active = Symbol("slow clock");
  const real = { now: Date.now, setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout, monotonic: performance.now.bind(performance),
    abortAfter: AbortSignal.timeout };
  const wallStart = startAt;
  const monotonicStart = real.monotonic();
  // The handle a caller holds is a real timer on the slow schedule. An advance
  // brings a timer nearer than that, so it adds an earlier `shortcut` beside it.
  const pending = new Map();
  const watchers = [];
  let advanced = 0;
  let moving = Promise.resolve();
  const elapsed = () => (real.monotonic() - monotonicStart) / times + advanced;
  const realDelay = ms => Math.min(Math.max(0, ms) * times, 2 ** 31 - 1);

  const earliest = () => {
    let first;
    for (const entry of pending.values()) if (first === undefined || entry.due < first.due) first = entry;
    return first;
  };
  const forget = handle => {
    if (typeof handle === "number" || typeof handle === "string") {
      throw new TypeError("the slow clock clears a timer by its handle, not by its id");
    }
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
  // Node runs what a callback queued - ticks, promise continuations, and those
  // they queue in turn - before the next timer. All of it is done when the event
  // loop comes to an immediate, which is what `settle` waits for.
  const unsupported = () => { throw new Error("the slow clock has no refresh() or close()"); };
  const move = async ms => {
    const target = elapsed() + ms;
    await settle();
    for (let next = earliest(); active === self && next?.due <= target; next = earliest()) {
      run(next);
      await settle();
    }
    if (active !== self) return;
    advanced += Math.max(0, target - elapsed());
    for (const entry of pending.values()) {
      real.clearTimeout(entry.shortcut);
      // Never what keeps the process alive: that is for the caller's handle.
      entry.shortcut = real.setTimeout(run, realDelay(entry.due - elapsed()), entry).unref();
    }
  };

  Date.now = () => Math.floor(wallStart + elapsed());
  performance.now = () => monotonicStart + elapsed();
  globalThis.setTimeout = (callback, ms, ...args) => {
    // As Node does: anything below a millisecond, or no number, is one.
    const delay = ms >= 1 ? Number(ms) : 1;
    const entry = { due: elapsed() + delay, callback: () => callback(...args) };
    entry.handle = real.setTimeout(run, realDelay(delay), entry);
    // Node's own would change the real timer and leave this clock's as it was.
    Object.assign(entry.handle, { refresh: unsupported, close: unsupported });
    pending.set(entry.handle, entry);
    for (const notify of watchers.splice(0)) notify();
    return entry.handle;
  };
  globalThis.clearTimeout = forget;
  AbortSignal.timeout = ms => {
    const controller = new AbortController();
    globalThis.setTimeout(() => controller.abort(
      new DOMException("The operation was aborted due to timeout", "TimeoutError")), ms).unref();
    return controller.signal;
  };

  return {
    times,
    /**
     * Moves the clock, and runs every timer that falls due on the way, in its
     * order and at its time, with those started meanwhile. What one queued runs
     * before the next, as it does in Node. A timer still ahead then has only the
     * rest of its delay to wait. Resolves when all of that is done; one advance
     * waits for another.
     */
    async advance(ms) {
      atLeast(0, "the advance", ms);
      const moved = moving.then(() => move(ms));
      moving = moved.catch(() => {});
      await moved;
    },
    /** Resolves when the code under test next starts a timer. */
    nextTimer: () => new Promise(resolve => { watchers.push(resolve); }),
    restore() {
      if (active !== self) return;
      active = null;
      Date.now = real.now;
      delete performance.now;
      globalThis.setTimeout = real.setTimeout;
      globalThis.clearTimeout = real.clearTimeout;
      AbortSignal.timeout = real.abortAfter;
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
