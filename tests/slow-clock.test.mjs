import assert from "node:assert/strict";
import test from "node:test";

import { slowClock } from "./helpers/slow-clock.mjs";

test("a timer armed before a partial advance keeps its place before a later one", async t => {
  const clock = slowClock(t);
  const order = [];
  const first = new Promise(resolve => setTimeout(() => { order.push("armed first"); resolve(); }, 100));
  clock.advance(90);
  const second = new Promise(resolve => setTimeout(() => { order.push("armed second"); resolve(); }, 20));
  assert.deepEqual(order, []);
  await Promise.all([first, second]);
  assert.deepEqual(order, ["armed first", "armed second"]);
});

test("a timer still ahead after an advance waits only for the rest of its delay", async t => {
  const clock = slowClock(t);
  const start = performance.now();
  const fired = new Promise(resolve => setTimeout(() => resolve(performance.now() - start), 200));
  clock.advance(190);
  const at = await fired;
  // On its first schedule it would still have the whole 200 ms to go.
  assert.ok(at >= 200 && at < 300, `it fired at ${at} ms`);
});

test("a cleared timer stays cleared, before and after an advance", async t => {
  const clock = slowClock(t);
  const fired = [];
  const near = setTimeout(() => fired.push("near"), 10);
  const far = setTimeout(() => fired.push("far"), 100);
  clearTimeout(near);
  clock.advance(50);
  clearTimeout(far);
  await new Promise(resolve => setTimeout(resolve, 20));
  clock.advance(1_000);
  assert.deepEqual(fired, []);
  clearTimeout(undefined);
});

test("a crossed timer fires once, at its own time", async t => {
  const clock = slowClock(t);
  const start = performance.now();
  const at = [];
  setTimeout(value => at.push([value, Math.round(performance.now() - start)]), 10, "crossed");
  clock.advance(5);
  clock.advance(100);
  assert.equal(at.length, 1);
  assert.equal(at[0][0], "crossed");
  assert.ok(at[0][1] < 100, `the callback saw ${at[0][1]} ms, the end of the advance`);
  clock.advance(1_000);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(at.length, 1);
});

test("a timer a callback arms runs in the same advance only when it falls due in it", t => {
  const clock = slowClock(t);
  const order = [];
  setTimeout(() => {
    order.push("outer");
    setTimeout(() => order.push("inside"), 20);
    setTimeout(() => order.push("beyond"), 500);
  }, 10);
  setTimeout(() => order.push("between"), 20);
  clock.advance(100);
  assert.deepEqual(order, ["outer", "between", "inside"]);
  clock.advance(500);
  assert.deepEqual(order, ["outer", "between", "inside", "beyond"]);
});

test("a timer's handle stays a real one: unref, and clearing it after restore", async t => {
  const clock = slowClock(t, { times: 1 });
  const fired = [];
  const handle = setTimeout(() => fired.push("cleared after restore"), 1_000);
  assert.equal(handle.hasRef(), true);
  clock.advance(700);
  assert.equal(handle.unref().hasRef(), false);
  clock.restore();
  clearTimeout(handle);
  await new Promise(resolve => setTimeout(resolve, 1_100));
  assert.deepEqual(fired, []);
});
