import assert from "node:assert/strict";
import test from "node:test";

import { installSlowClock, slowClock } from "./helpers/slow-clock.mjs";

test("a timer armed before a partial advance keeps its place before a later one", async t => {
  const clock = slowClock(t);
  const order = [];
  const first = new Promise(resolve => setTimeout(() => { order.push("armed first"); resolve(); }, 100));
  await clock.advance(90);
  const second = new Promise(resolve => setTimeout(() => { order.push("armed second"); resolve(); }, 20));
  assert.deepEqual(order, []);
  await Promise.all([first, second]);
  assert.deepEqual(order, ["armed first", "armed second"]);
});

test("a timer still ahead after an advance waits only for the rest of its delay", async t => {
  const clock = slowClock(t);
  const start = performance.now();
  const fired = new Promise(resolve => setTimeout(() => resolve(performance.now() - start), 200));
  await clock.advance(190);
  const at = await fired;
  // On its first schedule it would still have the whole 200 ms to go.
  assert.ok(at >= 200 && at < 300, `it fired at ${at} ms`);
});

test("an abort signal's limit is this clock's, and the real one is back after restore", async t => {
  const original = AbortSignal.timeout;
  const clock = slowClock(t);
  const signal = AbortSignal.timeout(100);
  await clock.advance(90);
  assert.equal(signal.aborted, false);
  await clock.advance(10);
  assert.equal(signal.aborted, true);
  assert.equal(signal.reason.name, "TimeoutError");
  clock.restore();
  assert.equal(AbortSignal.timeout, original);
});

test("a cleared timer stays cleared, before and after an advance", async t => {
  const clock = slowClock(t);
  const fired = [];
  const near = setTimeout(() => fired.push("near"), 10);
  const far = setTimeout(() => fired.push("far"), 100);
  clearTimeout(near);
  await clock.advance(50);
  clearTimeout(far);
  await new Promise(resolve => setTimeout(resolve, 20));
  await clock.advance(1_000);
  assert.deepEqual(fired, []);
  clearTimeout(undefined);
});

test("a crossed timer fires once, at its own time", async t => {
  const clock = slowClock(t);
  const start = performance.now();
  const at = [];
  setTimeout(value => at.push([value, Math.round(performance.now() - start)]), 10, "crossed");
  await clock.advance(5);
  await clock.advance(100);
  assert.equal(at.length, 1);
  assert.equal(at[0][0], "crossed");
  assert.ok(at[0][1] < 100, `the callback saw ${at[0][1]} ms, the end of the advance`);
  await clock.advance(1_000);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(at.length, 1);
});

test("a timer a callback arms runs in the same advance only when it falls due in it", async t => {
  const clock = slowClock(t);
  const order = [];
  setTimeout(() => {
    order.push("outer");
    setTimeout(() => order.push("inside"), 20);
    setTimeout(() => order.push("beyond"), 500);
  }, 10);
  setTimeout(() => order.push("between"), 20);
  await clock.advance(100);
  assert.deepEqual(order, ["outer", "between", "inside"]);
  await clock.advance(500);
  assert.deepEqual(order, ["outer", "between", "inside", "beyond"]);
});

test("a timer's handle stays a real one: unref, and clearing it after restore", async t => {
  // The timers the clock itself starts and clears, instead of a wait for one to fire.
  const { setTimeout: start, clearTimeout: clear } = globalThis;
  const running = new Set();
  globalThis.setTimeout = (...args) => { const timer = start(...args); running.add(timer); return timer; };
  globalThis.clearTimeout = timer => { running.delete(timer); clear(timer); };
  const clock = installSlowClock();
  const handle = setTimeout(() => {}, 60_000);
  t.after(() => {
    clock.restore();
    Object.assign(globalThis, { setTimeout: start, clearTimeout: clear });
    for (const timer of running) clear(timer);
  });
  assert.equal(handle.hasRef(), true);
  await clock.advance(30_000);
  assert.equal(handle.unref().hasRef(), false);
  assert.deepEqual([running.has(handle), running.size], [true, 2], "the handle, and its shortcut");
  clock.restore();
  assert.deepEqual([...running], [handle]);
  clearTimeout(handle);
  assert.equal(running.size, 0);
});

test("what a timer's callback queued runs before the next timer, as in Node", async t => {
  // Only the advance moves this one: a pause of the machine is no time on it.
  const clock = slowClock(t, { times: 100_000 });
  const order = [];
  const start = performance.now();
  const nested = depth => depth === 0 ? order.push("work done")
    : Promise.resolve().then(() => new Promise(resolve => process.nextTick(resolve)))
      .then(() => nested(depth - 1));
  const work = new Promise(resolve => setTimeout(resolve, 10)).then(() => nested(20)).then(() => {
    assert.ok(performance.now() - start < 20, "the work ran after its own time");
    setTimeout(() => order.push("timer of the work"), 5);
  });
  setTimeout(() => order.push("timeout"), 20);
  await clock.advance(30);
  assert.deepEqual(order, ["work done", "timer of the work", "timeout"]);
  await work;
});

test("what was queued before an advance runs before the first timer", async t => {
  const clock = slowClock(t);
  const fired = [];
  const handle = setTimeout(() => fired.push("cleared too late"), 10);
  Promise.resolve().then(() => {}).then(() => clearTimeout(handle));
  await clock.advance(20);
  assert.deepEqual(fired, []);
});

test("an advance nobody waited for still comes before the next one", async t => {
  const clock = slowClock(t);
  const start = performance.now();
  const at = [];
  for (const delay of [10, 50, 90]) setTimeout(() => at.push(Math.round(performance.now() - start)), delay);
  clock.advance(60);
  await clock.advance(30);
  assert.equal(at.length, 3);
  assert.ok(at[0] < 50 && at[1] < 90 && at[2] < 100, `they ran at ${at}`);
});

test("a callback's error rejects the advance, and the clock still moves after it", async t => {
  const clock = slowClock(t);
  const fired = [];
  setTimeout(() => { throw new Error("from the callback"); }, 10);
  setTimeout(() => fired.push("later"), 20);
  await assert.rejects(clock.advance(15), /from the callback/);
  await clock.advance(15);
  assert.deepEqual(fired, ["later"]);
});

test("what the clock cannot do is refused instead of ignored", async t => {
  assert.throws(() => slowClock(t, { times: Number.NaN }), RangeError);
  for (const startAt of [undefined, Number.NaN, "0"]) {
    assert.throws(() => slowClock(t, { startAt }), /startAt is/);
  }
  const clock = slowClock(t);
  assert.throws(() => slowClock(t), /already has a slow clock/);
  for (const ms of [-1, Number.NaN, undefined, "20"]) await assert.rejects(clock.advance(ms), RangeError);
  const handle = setTimeout(() => {}, 10);
  assert.throws(() => handle.refresh(), /no refresh/);
  assert.throws(() => handle.close(), /no refresh/);
  assert.throws(() => clearTimeout(Number(handle)), TypeError);
  clearTimeout(handle);
});

test("a clock that was restored leaves the next one alone", async t => {
  const first = installSlowClock();
  const queued = first.advance(50);
  first.restore();
  const second = slowClock(t);
  const fired = [];
  setTimeout(() => fired.push("second"), 100);
  const patched = globalThis.setTimeout;

  await queued;
  first.restore();

  assert.equal(globalThis.setTimeout, patched, "the old clock put the real timers back");
  await second.advance(100);
  assert.deepEqual(fired, ["second"]);
});
