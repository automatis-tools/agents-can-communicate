import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import { withWriterMutex } from "@agents-can-communicate/storage-filesystem";

import { parseArgs } from "../src/args.mjs";
import { runLandingCommand } from "../src/landing-command.mjs";
import { enterLandingPeriod, isLandingOn, landingDir, readLandingPeriod, writeLandingEnabled, writeLandingFile }
  from "../src/landing-settings.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

async function workspace(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-landing-command-")));
  t.after(() => removeFixture(root));
  return { paths: { root } };
}

test("landing is on until someone turns it off, and status changes nothing", async t => {
  const context = await workspace(t);
  const landing = subcommand => runLandingCommand({ options: { subcommand }, context })
    .then(result => result.data.enabled);
  assert.equal(await landing("status"), true);
  assert.equal(await landing("status"), true);
  await assert.rejects(readdir(landingDir(context.paths.root)), { code: "ENOENT" }, "status writes nothing");
  assert.equal(await landing("off"), false);
  assert.equal(await landing("status"), false);
  assert.equal(await landing("on"), true);
  assert.equal(await landing("status"), true);
  assert.equal(await landing("off"), false);
  assert.equal(await readLandingPeriod(context.paths.root), null);
});

test("each time landing is turned on has its own id, which a second `on` keeps", async t => {
  const context = await workspace(t);
  const period = async subcommand => {
    await runLandingCommand({ options: { subcommand }, context });
    return readLandingPeriod(context.paths.root);
  };
  const first = await period("on");
  assert.equal(typeof first, "string");
  assert.equal(await period("on"), first);
  assert.equal(await period("off"), null);
  assert.notEqual(await period("on"), first);
});

test("commands that run together agree on one time", async t => {
  const { paths: { root } } = await workspace(t);
  const seen = await Promise.all(Array.from({ length: 6 }, async () => {
    await writeLandingEnabled(root, true);
    return readLandingPeriod(root);
  }));
  assert.equal(new Set(seen).size, 1, "no later `on` replaced the first one's");
  assert.notEqual(seen[0], null);
});

test("an `on` that waits for an `off` starts a new time", async t => {
  const { paths: { root } } = await workspace(t);
  await writeLandingEnabled(root, true);
  const first = await readLandingPeriod(root);
  const locks = path.join(landingDir(root), "locks");
  let waiting;
  await withWriterMutex({ locks }, { root, clock: { now: () => new Date().toISOString() } }, async () => {
    let done = false;
    waiting = writeLandingEnabled(root, true).finally(() => { done = true; });
    // It either queues behind this writer or, without the lock, is done already.
    while (!done && (await readdir(locks)).length < 2) await setImmediate();
    await writeLandingFile(path.join(landingDir(root), "settings.json"), { enabled: false });
  });
  await waiting;
  const second = await readLandingPeriod(root);
  assert.equal(typeof second, "string");
  assert.notEqual(second, first);
});

test("a choice that cannot be read reads as off", async t => {
  const context = await workspace(t);
  await runLandingCommand({ options: { subcommand: "on" }, context });
  for (const text of ["{", "null", '{"enabled":"yes","period":"one"}', '{"enabled":true}']) {
    await writeFile(path.join(landingDir(context.paths.root), "settings.json"), text);
    assert.equal(await readLandingPeriod(context.paths.root), null, text);
  }
  await rm(path.join(landingDir(context.paths.root), "settings.json"));
  await mkdir(path.join(landingDir(context.paths.root), "settings.json"));
  assert.equal(await readLandingPeriod(context.paths.root), null, "a directory");
});

test("landing needs to be told what to do", () => {
  assert.throws(() => parseArgs(["landing"]), /requires one of: on, off, status/);
  assert.equal(parseArgs(["landing", "on"]).options.subcommand, "on");
});

test("a hook that found nothing chosen leaves an `off` written meanwhile", async t => {
  const { paths: { root } } = await workspace(t);
  const locks = path.join(landingDir(root), "locks");
  let entered;
  await withWriterMutex({ locks }, { root, clock: { now: () => new Date().toISOString() } }, async () => {
    let done = false;
    entered = enterLandingPeriod(root).finally(() => { done = true; });
    // It either queues behind this writer or, without the lock, is done already.
    while (!done && (await readdir(locks)).length < 2) await setImmediate();
    await writeLandingFile(path.join(landingDir(root), "settings.json"), { enabled: false });
  });
  assert.equal(await entered, null);
  assert.equal(await readLandingPeriod(root), null);
  assert.equal(await isLandingOn(root), false);
});

test("a hook waits for the choice no longer than it was given", async t => {
  const { paths: { root } } = await workspace(t);
  await withWriterMutex({ locks: path.join(landingDir(root), "locks") },
    { root, clock: { now: () => new Date().toISOString() } }, async () => {
      // Given no time, it does not wait out the lock's own 2.5 seconds.
      const started = performance.now();
      await assert.rejects(enterLandingPeriod(root, { deadlineAt: Date.now() - 1 }));
      assert.ok(performance.now() - started < 2_500, "it gave up at its deadline");
    });
  assert.equal(typeof await enterLandingPeriod(root), "string");
});

