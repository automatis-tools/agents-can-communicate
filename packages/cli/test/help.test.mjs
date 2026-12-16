import assert from "node:assert/strict";
import { createPackedAcc } from "../../../tests/helpers/packed-acc.mjs";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { EXIT } from "@agents-can-communicate/protocol";

import { COMMANDS, parseArgs } from "../src/args.mjs";
import { describeCommands, helpText } from "../src/help.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

const execFileAsync = promisify(execFile);
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const binary = path.join(repoRoot, "bin", "acc.mjs");

/**
 * The first two things anyone types after `npm install -g`.
 *
 * Both were "unknown command" in the package that was about to be published,
 * and no test noticed: every other test knew a command to run.
 */
test("the two first questions a person asks are commands", () => {
  for (const spelling of ["--help", "-h", "help"]) {
    assert.equal(parseArgs([spelling]).command, "help", spelling);
  }
  for (const spelling of ["--version", "-v", "-V", "version"]) {
    assert.equal(parseArgs([spelling]).command, "version", spelling);
  }
});

test("`acc` on its own says how to find the commands", () => {
  assert.throws(() => parseArgs([]),
    error => error.code === EXIT.USAGE && error.message.includes("acc help"));
  assert.throws(() => parseArgs(["teleport"]),
    error => error.code === EXIT.USAGE && error.message.includes("acc help"));
});

test("a message body may still be the word --help", () => {
  // Help flags are read at option boundaries, not inside consumed values.
  // Agents exchange console output, so a body beginning with "--" is ordinary.
  const parsed = parseArgs(["message", "--to", "peer", "--subject", "s",
    "--body", "--help"]);

  assert.equal(parsed.command, "message");
  assert.equal(parsed.options.body, "--help");
});

test("the help lists every command the CLI accepts, and invents none", () => {
  const listed = describeCommands().flatMap(group => group.commands.map(one => one.name));

  assert.deepEqual([...listed].sort(), Object.keys(COMMANDS).sort(),
    "a command exists that the help does not mention, or the other way round");
  assert.equal(new Set(listed).size, listed.length, "a command appears under two headings");
  for (const name of listed) {
    assert.match(helpText(), new RegExp(`acc ${name}\\b`), `${name} is not in the text`);
  }
});

test("every listed command says what it does", () => {
  const missing = describeCommands().flatMap(group => group.commands)
    .filter(one => typeof one.summary !== "string" || one.summary === "")
    .map(one => one.name);

  assert.deepEqual(missing, [], "a command is listed with nothing said about it");
});

test("request help names the reply obligation it actually creates", () => {
  const request = describeCommands().flatMap(group => group.commands)
    .find(command => command.name === "request");

  assert.match(request.summary, /reply-required/);
  assert.doesNotMatch(request.summary, /acknowledged message/);
});

test("help and version answer even when the store cannot be opened", async t => {
  // They describe the program, not a workspace. Pointing the data home at a
  // file makes every command that opens the store fail, which is what proves
  // these two never reach it - rather than restating the routing table.
  const home = await realpath(await mkdtemp(path.join(tmpdir(), "acc-help-")));
  t.after(() => removeFixture(home));
  const blocked = path.join(home, "not-a-directory");
  await writeFile(blocked, "");

  const run = argv => execFileAsync(process.execPath, [binary, ...argv],
    { cwd: home, env: { ...process.env, ACC_DATA_HOME: blocked, HOME: home } });

  await assert.rejects(run(["status"]), "a workspace command still opened the store");

  const help = await run(["help"]);
  assert.match(help.stdout, /acc claim/);
  const version = await run(["version"]);
  const manifest = JSON.parse(await readFile(path.join(repoRoot, "package.json"), "utf8"));
  assert.equal(version.stdout.trim(), manifest.version);
});

test("the reference the help points at is one the reader can actually reach", async () => {
  // It named `docs/CLI.md` first, which is not packed: `files` ships `bin/`,
  // `README.md`, `LICENSE` and `docs/CAPABILITIES.md`. Help that points into
  // the installed package has to point at something that is in it.
  const manifest = JSON.parse(await readFile(path.join(repoRoot, "package.json"), "utf8"));
  const repository = manifest.repository.url.replace(/^git\+/, "").replace(/\.git$/, "");
  const [reference] = helpText().match(/https:\/\/\S+/) ?? [];

  assert.equal(typeof reference, "string", "the help offers nowhere to read more");
  assert.equal(reference.startsWith(repository), true,
    `the help points at ${reference}, which is not the repository the manifest names`);
  for (const shipped of manifest.files) {
    assert.equal(helpText().includes(` ${shipped}`), false,
      "the help names a packed path where a URL belongs");
  }
  assert.equal(/\bdocs\/(?!CAPABILITIES)/.test(helpText().replace(reference, "")), false,
    "the help names a document the installed package does not carry");
});

test("the installed binary reads its package version after a version change", async t => {
  const f = await createPackedAcc(t);
  const file = path.join(f.installed, "package.json");
  const manifest = JSON.parse(await readFile(file, "utf8"));
  const version = manifest.version === "127.128.129" ? "127.128.130" : "127.128.129";
  await writeFile(file, JSON.stringify({ ...manifest, version }));
  assert.equal((await f.acc(["version"])).version, version,
    "the installed CLI returned a baked version instead of its own manifest");
});
