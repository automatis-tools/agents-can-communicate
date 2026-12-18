#!/usr/bin/env node
// Verify a built tarball the way a user receives it.
//
// Installs into a clean directory with no workspace anywhere, then exercises the
// product: doctor, a non-Git workspace, an install, and its removal. Development
// hides the failure this catches - workspace symlinks are always present there,
// so an unbundled package imports fine right up until someone else installs it.
//
// Usage: node scripts/verify-package.mjs [tarball]
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile }
  from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { gitProvenance } from "./git-provenance.mjs";
import { verifyCertificationFixtureAllowlist } from "./package-certification.mjs";
import { withoutClients } from "./client-free-path.mjs";
import { snapshotDifferences, treeSnapshot } from "./tree-snapshot.mjs";
import { runtimeWorkersQuiet } from "../tests/helpers/runtime-workers.mjs";

const run = promisify(execFile);
const repo = path.resolve(import.meta.dirname, "..");

// Node 20.12 and later refuse to spawn a .cmd or .bat without a shell (the
// CVE-2024-27980 fix), and npm on Windows is exactly that - a .cmd shim. So npm
// runs through a shell there, with arguments quoted because a temp path can
// contain spaces.
const isWindows = process.platform === "win32";
const runNpm = (args, options = {}) => (isWindows
  ? run("npm.cmd", args.map(argument => `"${argument}"`), { ...options, shell: true })
  : run("npm", args, options));

// Never published: the test suite, local configuration, and anything that
// looks like a live session. Redacted adapter certification captures are the
// one fixture exception: effective capability claims must remain inspectable.
const FORBIDDEN = [
  { pattern: /^tests\//, why: "test suite" },
  { pattern: /^\.github\//, why: "CI configuration" },
  { pattern: /^\.githooks\//, why: "local git hooks" },
  { pattern: /^\.agents\//, why: "local agent state" },
  { pattern: /(^|\/)test\//, why: "test suite" },
  { pattern: /(^|\/)scripts\/spikes\//, why: "native feasibility spike" },
  { pattern: /(^|\/)(?:runtime|transcript|secret)s?\//, why: "runtime or private state" },
  { pattern: /\.sock$/, why: "local socket" },
  { pattern: /\.jsonl$/, why: "looks like a transcript" },
];

const step = message => console.log(`\n== ${message}`);
const ok = message => console.log(`   ok  ${message}`);

function fail(message, detail = "") {
  console.error(`   FAIL ${message}${detail ? `\n${detail}` : ""}`);
  process.exitCode = 1;
  throw new Error(message);
}

async function packTarball(into) {
  const { stdout } = await runNpm(["pack", "--pack-destination", into], { cwd: repo });
  return path.join(into, stdout.trim().split(/\r?\n/).at(-1));
}

// Windows' tar.exe ends each line with CRLF; a kept `\r` failed every `$`.
async function entries(tarball) {
  const { stdout } = await run("tar", ["-tzf", tarball]);
  return stdout.split(/\r?\n/).filter(Boolean).map(entry => entry.replace(/^package\//, ""));
}

async function readTarJson(tarball, entry) {
  const { stdout } = await run("tar", ["-xzOf", tarball, `package/${entry}`]);
  return JSON.parse(stdout);
}

async function readTarText(tarball, entry) {
  return (await run("tar", ["-xzOf", tarball, `package/${entry}`])).stdout;
}

async function readTarBytes(tarball, entry) {
  return (await run("tar", ["-xzOf", tarball, `package/${entry}`],
    { encoding: "buffer" })).stdout;
}

function localMarkdownTargets(markdown, from) {
  const targets = [];
  for (const match of markdown.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const raw = match[1].replace(/^<|>$/g, "");
    if (/^(?:[a-z]+:|#)/i.test(raw)) continue;
    const local = decodeURIComponent(raw.split("#", 1)[0].split("?", 1)[0]);
    targets.push(path.posix.normalize(path.posix.join(path.posix.dirname(from), local)));
  }
  return targets;
}

async function main() {
  const intendedVersion = JSON.parse(
    await readFile(path.join(repo, "package.json"), "utf8")).version;
  const workspace = await realpath(await mkdtemp(path.join(tmpdir(), "acc-verify-")));
  const consumer = path.join(workspace, "consumer");
  const project = path.join(workspace, "project");
  const dataHome = path.join(workspace, "data");
  // ACC asks the clients on this machine for their versions, and a client can unpack a cache or
  // start its updater then, which writes later. They run in `runHome` only. Install and uninstall
  // run without them, and must change nothing in `fallbackHome`, the HOME they inherit.
  const runHome = path.join(workspace, "run-home");
  const fallbackHome = path.join(workspace, "fallback-home");
  const clientHome = path.join(workspace, "home");
  // Node's own mkdir rather than the shell's. `mkdir -p` is a cmd builtin on
  // Windows, not an executable execFile can find, so spawning it fails there -
  // and CI runs this matrix on windows-latest.
  for (const dir of [consumer, project, dataHome, runHome, fallbackHome, clientHome]) {
    await mkdir(dir, { recursive: true });
  }

  let verificationError;
  let summary;
  try {
    step("pack");
    // Resolved before use: the install runs from a temporary directory, and a
    // path relative to the caller's shell would not exist there.
    const packed = process.argv[2] === undefined;
    const tarball = packed
      ? await packTarball(workspace)
      : path.resolve(process.argv[2]);
    const bytes = await readFile(tarball);
    const digest = createHash("sha256").update(bytes).digest("hex");
    ok(`${path.basename(tarball)}  ${(bytes.length / 1024).toFixed(0)} KB`);
    ok(`sha256 ${digest}`);

    const { commit, dirty, why } = packed
      ? await gitProvenance(repo)
      : { commit: null, dirty: false, why: "a tarball was supplied; HEAD is unrelated to it" };
    if (commit === null) {
      console.log(`   --  revision unknown: ${why}`);
    } else {
      ok(`built from ${commit}${dirty
        ? "  WITH UNCOMMITTED CHANGES - this tarball cannot be rebuilt"
        : ""}`);
    }

    step("tarball contents");
    const listed = await entries(tarball);
    for (const { pattern, why } of FORBIDDEN) {
      const hits = listed.filter(entry => pattern.test(entry));
      if (hits.length > 0) fail(`${why} is published`, hits.slice(0, 5).join("\n"));
    }
    const fixtureEntries = listed.filter(entry => entry.includes("/fixtures/"));
    const invalidFixtures = fixtureEntries.filter(entry =>
      !/^node_modules\/@agents-can-communicate\/adapter-[^/]+\/fixtures\//.test(entry));
    if (invalidFixtures.length > 0) {
      fail("non-certification fixture material is published", invalidFixtures.slice(0, 5).join("\n"));
    }
    const certifications = listed.filter(entry =>
      /^node_modules\/@agents-can-communicate\/adapter-[^/]+\/certification\.json$/.test(entry));
    // Counted from the tarball, never written down. A literal goes stale the
    // moment a client is added, and it then fails on the one change that is
    // correct while saying nothing about which adapter is actually missing one.
    const shippedAdapters = [...new Set(listed
      .map(entry => /^node_modules\/@agents-can-communicate\/(adapter-[^/]+)\//.exec(entry)?.[1])
      .filter(name => name !== undefined && name !== "adapter-sdk"))].sort();
    const certified = certifications.map(entry => /(adapter-[^/]+)/.exec(entry)[1]).sort();
    if (shippedAdapters.length === 0
      || JSON.stringify(certified) !== JSON.stringify(shippedAdapters)) {
      fail("every shipped adapter must carry certification.json",
        `shipped: ${shippedAdapters.join(", ")}\ncertified: ${certified.join(", ")}`);
    }
    await verifyCertificationFixtureAllowlist(listed,
      certification => readTarJson(tarball, certification),
      fixture => readTarBytes(tarball, fixture))
      .catch(error => fail(error.message));
    ok(`${listed.length} entries, none forbidden`);
    ok(`${certifications.length} certification manifest(s), exact evidence allowlist shipped`);

    const packedEntries = new Set(listed);
    const missingLinks = [];
    for (const markdown of listed.filter(entry => entry.endsWith(".md"))) {
      for (const target of localMarkdownTargets(await readTarText(tarball, markdown), markdown)) {
        if (!packedEntries.has(target)) missingLinks.push(`${markdown} -> ${target}`);
      }
    }
    if (missingLinks.length > 0) {
      fail("packed documentation has missing local links", missingLinks.join("\n"));
    }
    ok("every packed Markdown link resolves inside the tarball");

    // The workspaces have to travel inside the tarball, or every internal
    // import fails on install. This is the whole reason the package bundles.
    if (!listed.some(entry => entry.startsWith("node_modules/@agents-can-communicate/"))) {
      fail("the workspaces are not bundled; internal imports would fail on install");
    }
    ok("workspaces bundled");
    const manifest = await readTarJson(tarball, "package.json");
    if (manifest.version !== intendedVersion) {
      fail(`root version is ${manifest.version}, not ${intendedVersion}`);
    }
    if (!manifest.bundleDependencies?.includes("@agents-can-communicate/delivery-router")) {
      fail("delivery-router is not bundled; installed message commands cannot start");
    }
    for (const dependency of manifest.bundleDependencies) {
      const workspaceManifest = await readTarJson(tarball,
        `node_modules/${dependency}/package.json`);
      if (workspaceManifest.version !== intendedVersion) {
        fail(`${dependency} is ${workspaceManifest.version}, not ${intendedVersion}`);
      }
    }
    // Stamped at install time as well, but a bundle that ships a stale version
    // is one nobody bumped - and the plugin manager shows that number.
    const antigravityPlugin = await readTarJson(tarball,
      "node_modules/@agents-can-communicate/adapter-antigravity/plugin/plugin.json");
    if (antigravityPlugin.version !== intendedVersion) {
      fail(`embedded Antigravity plugin is ${antigravityPlugin.version}, not ${intendedVersion}`);
    }
    const geminiManifest = await readTarJson(tarball,
      "node_modules/@agents-can-communicate/adapter-gemini-cli/"
      + "extension/gemini-extension.json");
    if (geminiManifest.version !== intendedVersion) {
      fail(`embedded Gemini extension is ${geminiManifest.version}, not ${intendedVersion}`);
    }
    const codexPlugin = await readTarJson(tarball,
      "node_modules/@agents-can-communicate/adapter-codex/"
      + "plugin/.codex-plugin/plugin.json");
    if (codexPlugin.license !== "MIT") fail("shipped Codex plugin license is not MIT");
    ok(`root and ${manifest.bundleDependencies.length} bundled workspaces are ${intendedVersion}`);

    step("install into a clean directory");
    await writeFile(path.join(consumer, "package.json"),
      '{"name":"acc-verify","version":"1.0.0","private":true}\n');
    await runNpm(["install", "--offline", "--silent", tarball], { cwd: consumer });
    const bin = path.join(consumer, "node_modules", ".bin");
    ok((await readdir(bin)).join(", "));

    const env = { ...process.env, ACC_DATA_HOME: dataHome, HOME: runHome, USERPROFILE: runHome,
      GIT_DIR: "", GIT_WORK_TREE: "" };
    // What a user runs: the `acc` npm links, which on Windows is `acc.cmd` and
    // starts only through cmd.exe.
    const acc = (...argv) => (isWindows
      ? run(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c",
        `"${[path.join(bin, "acc.cmd"), ...argv, "--json"].map(word => `"${word}"`).join(" ")}"`],
      { env, windowsVerbatimArguments: true })
      : run(path.join(bin, "acc"), [...argv, "--json"], { env }));

    step("doctor");
    const doctor = JSON.parse((await acc("doctor", "--cwd", project,
      "--home", runHome)).stdout);
    if (doctor.ok !== true) fail("doctor reported a problem", JSON.stringify(doctor.error));
    ok(`${doctor.data.adapters.length} adapter(s) reported`);

    step("a workspace with no Git");
    const attached = JSON.parse((await acc("attach", "--participant", "verify",
      "--harness", "cli", "--cwd", project)).stdout).data;
    await acc("claim", "--session", attached.sessionId, "--generation",
      attached.generation, "--resource", "file:notes.txt", "--reason", "verifying",
      "--cwd", project);
    const status = JSON.parse((await acc("status", "--cwd", project)).stdout).data;
    if (status.claims.length !== 1) fail("the claim did not land");
    ok(`${status.participants.length} participant(s), ${status.claims.length} claim(s)`);

    // Coordination state belongs to the machine. A workspace with no repository
    // is exactly where a tool is tempted to drop a dotfile instead.
    const leftBehind = await readdir(project);
    if (leftBehind.length > 0) fail("state was written into the project", leftBehind.join(", "));
    ok("nothing written into the project");

    step("install and uninstall");
    // Windows finds the home in USERPROFILE.
    Object.assign(env, withoutClients({ ...env, HOME: fallbackHome, USERPROFILE: fallbackHome },
      { links: path.join(workspace, "links") }));
    const fallbackBefore = await treeSnapshot(fallbackHome);
    const unchangedOutside = async command => {
      const outside = snapshotDifferences(fallbackBefore, await treeSnapshot(fallbackHome));
      if (outside.length > 0) fail(`${command} wrote outside the home it was given`, outside.join("\n"));
    };
    const kimiHome = path.join(clientHome, ".kimi-code");
    await mkdir(kimiHome, { recursive: true });
    await writeFile(path.join(kimiHome, "config.toml"), 'default_model = "k3"\n');
    const before = await treeSnapshot(clientHome);
    // `acc install` fails the command when an adapter fails, so its output is
    // the diagnosis rather than something to discard.
    const installed = JSON.parse((await acc("install", "--adapter", "kimi",
      "--home", clientHome)
      .catch(error => fail("install failed", error.stdout || error.message))).stdout).data;
    if (installed.failed.length > 0 || installed.operations.length !== 1
      || installed.operations[0].adapterId !== "kimi"
      || installed.operations[0].applied !== true) {
      fail("install result did not apply the requested Kimi adapter", JSON.stringify(installed));
    }
    if (JSON.stringify(await treeSnapshot(clientHome)) === JSON.stringify(before)) {
      fail("install did not change the client-home topology");
    }
    await unchangedOutside("install");
    const installedKimi = JSON.parse(await readFile(path.join(kimiHome, "plugins", "managed",
      "agents-can-communicate", ".kimi-plugin", "plugin.json"), "utf8"));
    if (installedKimi.version !== intendedVersion) {
      fail(`installed Kimi manifest is ${installedKimi.version}, not ${intendedVersion}`);
    }

    const removed = JSON.parse((await acc("uninstall", "--adapter", "kimi",
      "--home", clientHome)
      .catch(error => fail("uninstall failed", error.stdout || error.message))).stdout).data;
    if (removed.failed.length > 0 || removed.operations.length !== 1
      || removed.operations[0].applied !== true
      || (removed.operations[0].removed.length + removed.operations[0].changes.length) === 0) {
      fail("first uninstall did not report its removals", JSON.stringify(removed));
    }
    const restored = snapshotDifferences(before, await treeSnapshot(clientHome));
    if (restored.length > 0) {
      fail("uninstall did not restore client-home topology and bytes", restored.join("\n"));
    }
    await unchangedOutside("uninstall");

    const repeated = JSON.parse((await acc("uninstall", "--adapter", "kimi",
      "--home", clientHome)).stdout).data;
    const repeatedOperation = repeated.operations[0];
    if (repeated.failed.length > 0 || repeatedOperation?.applied !== true
      || (repeatedOperation.removed?.length ?? 0) > 0
      || (repeatedOperation.removedDirectories?.length ?? 0) > 0
      || (repeatedOperation.changes?.length ?? 0) > 0) {
      fail("second uninstall was not an idempotent no-op", JSON.stringify(repeated));
    }
    await unchangedOutside("the second uninstall");
    const repeatedChanges = snapshotDifferences(before, await treeSnapshot(clientHome));
    if (repeatedChanges.length > 0) {
      fail("second uninstall changed client-home topology or bytes", repeatedChanges.join("\n"));
    }
    ok("client-home topology, modes, links, and bytes restored; repeated uninstall was a no-op");

    // One line to copy into the changelog, complete enough to be checkable
    // later: which file, which bytes, and which revision produced them.
    summary = `\nPASS  ${path.basename(tarball)}  sha256 ${digest}`
      + `${commit === null ? "" : `  built from ${commit}${dirty ? " (dirty)" : ""}`}`;
  } catch (error) {
    verificationError = error;
    throw error;
  } finally {
    try {
      // The installed CLI starts finite detached writers. Their manager lock
      // can be released before the final reclaim writes, so wait for exit too.
      // Windows keeps its existing removal path; POSIX ps is not available there.
      if (!isWindows) await runtimeWorkersQuiet(dataHome, { roots: [workspace], strict: true });
      await rm(workspace, { recursive: true, force: true });
    } catch (error) {
      const detail = `Package cleanup failed; workspace retained at ${workspace}: ${error.message}`;
      if (verificationError) console.error(`\n${detail}`);
      else throw new Error(detail, { cause: error });
    }
  }
  console.log(summary);
}

// The message matters more than the stack: this runs in CI and in a release
// checklist, where the reader wants to know which gate refused and why.
await main().catch(error => {
  console.error(`\nFAIL  ${error.message}`);
  process.exitCode = 1;
});
