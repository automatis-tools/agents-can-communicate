import assert from "node:assert/strict";
import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { parseArgs } from "../src/args.mjs";
import { runLandingCommand } from "../src/landing-command.mjs";
import { landingDir, readLandingPeriod } from "../src/landing-settings.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

async function workspace(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-landing-command-")));
  t.after(() => removeFixture(root));
  return { paths: { root } };
}

test("landing is off until a person turns it on, and status changes nothing", async t => {
  const context = await workspace(t);
  const landing = subcommand => runLandingCommand({ options: { subcommand }, context })
    .then(result => result.data.enabled);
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

test("a damaged choice reads as off", async t => {
  const context = await workspace(t);
  await runLandingCommand({ options: { subcommand: "on" }, context });
  for (const text of ["{", "null", '{"enabled":"yes","period":"one"}', '{"enabled":true}']) {
    await writeFile(path.join(landingDir(context.paths.root), "settings.json"), text);
    assert.equal(await readLandingPeriod(context.paths.root), null, text);
  }
});

test("landing needs to be told what to do", () => {
  assert.throws(() => parseArgs(["landing"]), /requires one of: on, off, status/);
  assert.equal(parseArgs(["landing", "on"]).options.subcommand, "on");
});
