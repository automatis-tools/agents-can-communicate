import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { resolveExecutable, runExecutable } from "@agents-can-communicate/adapter-sdk";

import { runNpm } from "../helpers/npm-run.mjs";
import { preparePackedArchive } from "../helpers/packed-template.mjs";
import { removeFixture } from "../helpers/fixture-cleanup.mjs";
import { onSlowHookClock } from "../helpers/slow-clock.mjs";

const run = promisify(execFile);
const repo = path.resolve(import.meta.dirname, "..", "..");

/** Files under a directory whose contents contain `needle`. */
async function filesContaining(root, needle) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const hits = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath ?? entry.path, entry.name);
    if ((await readFile(file, "utf8").catch(() => "")).includes(needle)) hits.push(file);
  }
  return hits;
}

/**
 * What a user actually receives.
 *
 * ACC publishes as one package carrying its workspaces, and the obvious way to
 * do that does not work: a tarball with `packages/` in `files` installs fine and
 * then fails on the first import, because `@agents-can-communicate/*` resolves
 * through workspace symlinks that exist only in the development tree. Verified
 * by doing it - `Cannot find package '@agents-can-communicate/protocol'` from a
 * clean install.
 *
 * `bundleDependencies` is what makes it work: npm packs each workspace package
 * into the tarball's own `node_modules`, so the specifiers resolve unchanged and
 * nothing has to be rewritten at build time. These tests exist because the
 * failure mode is invisible in development, where the symlinks are always there.
 */
const archiveRoot = await realpath(await mkdtemp(path.join(tmpdir(), "acc-pack-")));
after(() => removeFixture(archiveRoot));
let archive;
async function packed() {
  archive ??= preparePackedArchive(archiveRoot).then(tarball => ({ into: archiveRoot, tarball }));
  return archive;
}

const manifestOf = async tarball => JSON.parse((await run("tar",
  ["-xzOf", tarball, "package/package.json"])).stdout);

// Windows' tar.exe ends each listed entry with CRLF.
const entriesOf = async tarball => (await run("tar", ["-tzf", tarball])).stdout
  .split(/\r?\n/).filter(Boolean).map(entry => entry.replace(/^package\//, ""));

test("the tarball carries the workspaces where imports can find them", async t => {
  const { tarball } = await packed();

  const intendedVersion = JSON.parse(
    await readFile(path.join(repo, "package.json"), "utf8")).version;
  const manifest = await manifestOf(tarball);
  const entries = await entriesOf(tarball);

  assert.equal(manifest.version, intendedVersion);
  assert.equal((manifest.bundleDependencies ?? []).length > 0,
    true, "nothing is bundled, so every internal import would fail on install");
  assert.equal(manifest.bundleDependencies.includes(
    "@agents-can-communicate/delivery-router"), true,
  "the installed acc command cannot compose delivery without the router");
  // Each package appears once, under node_modules. Shipping it twice - once
  // there and once under packages/ - is the tempting version of this.
  assert.equal(entries.some(entry =>
    entry.startsWith("node_modules/@agents-can-communicate/protocol/")), true);
  assert.equal(entries.some(entry => entry.startsWith("packages/")), false,
    "the workspace sources are shipped twice");
  for (const dependency of manifest.bundleDependencies) {
    const workspace = JSON.parse((await run("tar", ["-xzOf", tarball,
      `package/node_modules/${dependency}/package.json`])).stdout);
    assert.equal(workspace.version, intendedVersion,
      `${dependency} is not the ${intendedVersion} workspace`);
  }
  const codexPlugin = JSON.parse((await run("tar", ["-xzOf", tarball,
    "package/node_modules/@agents-can-communicate/adapter-codex/"
      + "plugin/.codex-plugin/plugin.json"])).stdout);
  assert.equal(codexPlugin.license, "MIT", "the shipped Codex plugin denies the project license");
  const geminiExtension = JSON.parse((await run("tar", ["-xzOf", tarball,
    "package/node_modules/@agents-can-communicate/adapter-gemini-cli/"
      + "extension/gemini-extension.json"])).stdout);
  assert.equal(geminiExtension.version, intendedVersion,
    "the embedded Gemini extension drifted from the release version");
  const antigravityPlugin = JSON.parse((await run("tar", ["-xzOf", tarball,
    "package/node_modules/@agents-can-communicate/adapter-antigravity/"
      + "plugin/plugin.json"])).stdout);
  assert.equal(antigravityPlugin.version, intendedVersion,
    "the embedded Antigravity plugin drifted from the release version");
  assert.equal(antigravityPlugin.name, "acc",
    "a plugin named agents-can-communicate is shadowed by this client's own imported copy");
});

test("nothing private, local, or irrelevant is published", async t => {
  const { tarball } = await packed();

  const entries = await entriesOf(tarball);
  const top = new Set(entries.map(entry => entry.split("/")[0]));

  for (const excluded of [".agents", ".github", ".githooks", "tests", ".gitworktrees"]) {
    assert.equal(top.has(excluded), false, `${excluded}/ is in the tarball`);
  }
  // Only redacted adapter certification fixtures may ship; runtime bus files
  // and unrelated development fixtures remain private.
  for (const entry of entries) {
    if (entry.includes("/fixtures/")) {
      assert.match(entry,
        /^node_modules\/@agents-can-communicate\/adapter-[^/]+\/fixtures\//,
        `${entry} is not adapter certification evidence`);
    }
    assert.doesNotMatch(entry, /\.jsonl$/, `${entry} looks like a transcript`);
    assert.doesNotMatch(entry, /(^|\/)scripts\/spikes\//, `${entry} is a spike script`);
    assert.doesNotMatch(entry, /(^|\/)(?:runtime|transcript|secret)s?\//,
      `${entry} looks like runtime or private state`);
    assert.doesNotMatch(entry, /\.sock$/, `${entry} is a local socket`);
  }
});

test("every packaged certification reference resolves inside its adapter", async t => {
  const { tarball } = await packed();
  const entries = await entriesOf(tarball);
  const certifications = entries.filter(entry =>
    /^node_modules\/@agents-can-communicate\/adapter-[^/]+\/certification\.json$/.test(entry));

  // One per packaged adapter, counted from the tarball rather than written
  // down: a literal here goes stale the moment a client is added, and the
  // failure it produces says nothing about what is actually missing.
  const packagedAdapters = [...new Set(entries
    .map(entry => /^node_modules\/@agents-can-communicate\/(adapter-[^/]+)\//.exec(entry)?.[1])
    .filter(name => name !== undefined && name !== "adapter-sdk"))];
  assert.equal(packagedAdapters.length > 0, true, "no adapters were packaged at all");
  assert.deepEqual(certifications
    .map(entry => /(adapter-[^/]+)/.exec(entry)[1]).sort(), packagedAdapters.sort(),
  "a packaged adapter ships no certification, or a certification ships without its adapter");
  for (const certification of certifications) {
    const manifest = JSON.parse((await run("tar",
      ["-xzOf", tarball, `package/${certification}`])).stdout);
    for (const item of manifest.evidence) {
      assert.equal(entries.includes(`${path.dirname(certification)}/${item.fixture}`), true,
        `${certification} references missing ${item.fixture}`);
    }
  }
});

test("no absolute path from this machine survives into the tarball", async t => {
  const { tarball, into } = await packed();
  const extracted = path.join(into, "extracted");

  // Not `mkdir -p`: on Windows that is a cmd builtin, not something execFile
  // can spawn, and this test runs on the Windows matrix.
  await mkdir(extracted, { recursive: true });
  await run("tar", ["-xzf", tarball, "-C", extracted]);
  // Searched in Node rather than with grep. grep does not exist on Windows, and
  // the previous version swallowed that in a catch - so on the Windows matrix
  // this test passed while checking nothing at all.
  const hits = await filesContaining(path.join(extracted, "package"), "/Users/");

  // The hook shim bakes absolute paths at install time, which is correct - but
  // one baked at *pack* time would ship one machine's layout to everyone.
  assert.deepEqual(hits, [], `published files carry local paths:\n${hits.join("\n")}`);
});

test("a clean install runs the CLI and attaches a session", async t => {
  const { tarball } = await packed();
  const consumer = await realpath(await mkdtemp(path.join(tmpdir(), "acc-consumer-")));
  const dataHome = await realpath(await mkdtemp(path.join(tmpdir(), "acc-consumer-data-")));
  t.after(() => Promise.all([removeFixture(consumer),
    removeFixture(dataHome)]));
  await writeFile(path.join(consumer, "package.json"),
    '{"name":"consumer","version":"1.0.0","private":true}\n');

  await runNpm(["install", "--offline", "--silent", tarball], { cwd: consumer });

  // The whole point: installed from a tarball, with no workspace anywhere.
  const env = { ...process.env, ACC_DATA_HOME: dataHome,
    GIT_DIR: "", GIT_WORK_TREE: "" };
  // The commands npm linked, found and started as the platform does: on Windows
  // npm links `acc.cmd`, which only cmd.exe can start.
  const bin = path.join(consumer, "node_modules", ".bin");
  const acc = await resolveExecutable("acc", { pathEnv: bin });
  const hook = await resolveExecutable("acc-hook", { pathEnv: bin });
  assert.notEqual(acc, null, `npm linked no acc command into ${bin}`);
  assert.notEqual(hook, null, `npm linked no acc-hook command into ${bin}`);

  const child = runExecutable(hook, ["kimi", "sessionStart"], { cwd: consumer, env: onSlowHookClock(env) });
  child.child.stdin.end(JSON.stringify({ hook_event_name: "SessionStart",
    session_id: "packaged-probe", cwd: consumer, source: "startup" }));
  await child;

  const { stdout } = await runExecutable(acc, ["status", "--cwd", consumer, "--json"], { env });
  const status = JSON.parse(stdout).data;
  assert.equal(status.participants.length, 1, "the installed hook runtime never attached");
  assert.equal(status.participants[0].harness, "kimi");
});

/**
 * A fresh clone has to stay clean through `npm install`.
 *
 * `"os": ["darwin", "linux"]` went into the manifest when Windows support was
 * withdrawn, and the lockfile was never regenerated. Nothing failed: `npm ci`
 * tolerates it and CI stayed green for the whole difference. What broke was the
 * evidence - `npm install` rewrote the lockfile, so the next
 * `scripts/verify-package.mjs` printed `(dirty)` and refused to claim
 * reproducibility, on a tree where nobody had changed anything.
 *
 * `--package-lock-only` reads the manifests and nothing else, and the package
 * has no runtime dependencies, so `--offline` needs no cache and no network.
 */
test("the committed lockfile is the one these manifests produce", async t => {
  const into = await realpath(await mkdtemp(path.join(tmpdir(), "acc-lock-")));
  t.after(() => removeFixture(into));

  const manifests = ["package.json", "package-lock.json"];
  for (const entry of await readdir(path.join(repo, "packages"), { withFileTypes: true })) {
    if (entry.isDirectory()) manifests.push(path.join("packages", entry.name, "package.json"));
  }
  for (const relative of manifests) {
    await mkdir(path.dirname(path.join(into, relative)), { recursive: true });
    await writeFile(path.join(into, relative), await readFile(path.join(repo, relative)));
  }

  await runNpm(["install", "--package-lock-only", "--offline", "--silent"], { cwd: into });

  assert.equal(await readFile(path.join(into, "package-lock.json"), "utf8"),
    await readFile(path.join(repo, "package-lock.json"), "utf8"),
    "`npm install` rewrites the lockfile, so a clone is dirty before anyone edits it");
});

test("the installed package can find the binaries it names", async t => {
  const { tarball } = await packed();
  const consumer = await realpath(await mkdtemp(path.join(tmpdir(), "acc-runner-")));
  t.after(() => removeFixture(consumer));
  await writeFile(path.join(consumer, "package.json"),
    '{"name":"consumer","version":"1.0.0","private":true}\n');
  await runNpm(["install", "--offline", "--silent", tarball], { cwd: consumer });

  // Every adapter writes a shim that runs this file, and refuses to install
  // when it is missing. The path was counted out in `../` from the SDK's own
  // directory, which is one level shallower once the workspaces are bundled -
  // so `acc install` refused for every client on the machine, from a clean
  // install of the package, and said so while exiting 0.
  // Imported by path from inside the package: the workspaces are bundled, so
  // they are nested under it rather than hoisted where a consumer could name
  // them - which is the whole layout difference this is about.
  const sdk = path.join(consumer, "node_modules", "agents-can-communicate",
    "node_modules", "@agents-can-communicate", "adapter-sdk", "src", "hook-shim.mjs");
  const { stdout } = await run(process.execPath, ["--input-type=module", "--eval",
    `import { defaultCli, defaultRunner } from ${JSON.stringify(pathToFileURL(sdk).href)};
     import { existsSync } from "node:fs";
     const runner = defaultRunner();
     const cli = defaultCli();
     console.log(JSON.stringify({ runner, cli,
       runnerExists: existsSync(runner), cliExists: existsSync(cli) }));`],
  { cwd: consumer });

  const found = JSON.parse(stdout);
  assert.equal(found.runnerExists, true,
    `the installed package looks for its hook runner at ${found.runner}`);
  // The same count, the same mistake, and it was fixed for the runner alone.
  // The CLI is what every installed skill tells an agent to run: with the count
  // left in, the path named `node_modules/bin/acc.mjs` and an agent following
  // the skill got `MODULE_NOT_FOUND`.
  assert.equal(found.cliExists, true,
    `the installed package looks for its CLI at ${found.cli}`);
});

test("every binary the manifest declares is executable in the repository", async () => {
  // npm sets the bit when it links a `bin`, so a missing one is invisible until
  // somebody runs the file out of a checkout - or until `npm install -g .`
  // sets it and leaves the working tree dirty, which is how this was noticed.
  const manifest = JSON.parse(await readFile(path.join(repo, "package.json"), "utf8"));
  // Without the inherited pair, which describe whoever's repository the runner
  // or a hook was pointed at rather than this one.
  const env = { ...process.env };
  for (const name of ["GIT_DIR", "GIT_WORK_TREE"]) delete env[name];
  // Its own message on failure: CI reported only `Command failed: git ls-files`,
  // which says nothing about which repository it was standing in or why.
  const { stdout } = await run("git", ["ls-files", "-s", "bin/"], { cwd: repo, env })
    .catch(error => {
      throw new Error(`git ls-files failed in ${repo}: ${error.stderr || error.message}`);
    });
  const modes = new Map(stdout.trim().split("\n")
    .map(line => line.split(/\s+/))
    .map(([mode, , , file]) => [file, mode]));

  const notExecutable = Object.values(manifest.bin ?? {})
    .map(entry => entry.replace(/^\.\//, ""))
    .filter(file => modes.get(file) !== "100755")
    .sort();

  assert.deepEqual(notExecutable, [],
    "these are declared as binaries and are not executable in the repository");
});

test("the manifest declares the binaries and the engine it was certified on", async t => {
  const manifest = JSON.parse(await readFile(path.join(repo, "package.json"), "utf8"));

  assert.deepEqual(Object.keys(manifest.bin ?? {}).sort(),
    ["acc", "acc-hook", "acc-indicator", "acc-mcp"]);
  assert.equal(manifest.private, undefined, "a private package cannot be published");
  assert.equal(manifest.license, "MIT");
  // Pinned to the production LTS line, never a Current-only release.
  assert.match(manifest.engines.node, /^>=2[0-9]$/);
});
