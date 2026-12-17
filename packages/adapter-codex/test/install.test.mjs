import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile }
  from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { CODEX_PLUGIN, pluginVersion } from "../../../tests/helpers/plugin-version.mjs";

import { EXIT } from "@agents-can-communicate/protocol";

import { createCodexAdapter } from "../src/adapter.mjs";
import { CODEX_HOOK_EVENTS, injectOutcome, normalizeCodexHook } from "../src/hooks.mjs";
import { POSIX_FORM } from "../../../tests/helpers/platform-scope.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

const run = promisify(execFile);

// Kept cohesive above 300 lines because every case shares the same real Codex
// home/marketplace topology and jointly proves install, upgrade, and uninstall
// ownership. Splitting would duplicate that foreign-state fixture and weaken
// the round-trip assertions that compare the complete tree.

// A marketplace the user already owns, in the shape this client actually
// parses. `plugins` is a sequence; a map is rejected and takes the whole file
// with it, so the earlier map-shaped fixture was testing a format that could
// never have worked.
const EXISTING = {
  name: "local-marketplace",
  interface: { displayName: "Local Plugins" },
  plugins: [{ name: "someone-elses-plugin",
    source: { source: "local", path: "./plugins/someone-elses-plugin" },
    policy: { installation: "INSTALLED_BY_DEFAULT", authentication: "ON_INSTALL" },
    category: "Coding" }],
};

const named = (marketplace, name) =>
  marketplace.plugins.find(entry => entry.name === name);

async function fixture(t) {
  const home = await realpath(await mkdtemp(path.join(tmpdir(), "acc-codex-")));
  t.after(() => removeFixture(home));
  const marketplace = path.join(home, ".agents", "plugins", "marketplace.json");
  await mkdir(path.dirname(marketplace), { recursive: true });
  await writeFile(marketplace, `${JSON.stringify(EXISTING, null, 2)}\n`);
  // The user's, which ACC has no business in - and ACC's own, at a root of its
  // making. Sharing the user's marketplace was the whole defect: this client
  // discovers it with no config entry, under whatever its manifest calls
  // itself, so ACC's id never matched and its plugin sat there `not installed`.
  const theirs = async () => JSON.parse(await readFile(marketplace, "utf8"));
  const root = path.join(home, ".agents", "acc-local");
  const ours = path.join(root, ".agents", "plugins", "marketplace.json");
  const read = async () => JSON.parse(await readFile(ours, "utf8"));
  const plugin = path.join(root, "plugins", "agents-can-communicate");
  const hooks = path.join(root, "plugins", "agents-can-communicate-hooks");
  return { context: { home, codexHome: path.join(home, ".codex"), hostPlatform: POSIX_FORM },
    marketplace: ours, read, theirs, root, plugin, hooks };
}

test("install places both plugins and registers them in the marketplace", async t => {
  const { context, read, plugin, hooks } = await fixture(t);

  const result = await createCodexAdapter().install(context);

  assert.equal(result.ok, true);
  // The skill's plugin holds no hooks: Codex hashes the whole plugin that holds
  // them, and the skill's text changes far more often than the hooks do.
  assert.deepEqual((await readdir(plugin)).sort(),
    [".codex-plugin", "acc-cli.sh", "assets", "skills"].sort());
  assert.deepEqual((await readdir(hooks)).sort(), [".codex-plugin", "acc-hook.sh", "hooks.json"].sort());
  const manifest = async root => JSON.parse(await readFile(
    path.join(root, ".codex-plugin", "plugin.json"), "utf8"));
  assert.equal((await manifest(plugin)).hooks, undefined);
  assert.equal((await manifest(plugin)).skills, "./skills/");
  assert.equal((await manifest(hooks)).hooks, "./hooks.json");
  assert.equal((await manifest(hooks)).skills, undefined);
  assert.equal(named(await read(), "agents-can-communicate") !== undefined, true);
  assert.equal(named(await read(), "agents-can-communicate-hooks") !== undefined, true);
});

// The two arcs of ACC's linked mark, as getacc.dev/assets/acc-mark.svg draws them.
const MARK_ARCS = ['d="M5.989 3.882A15 15 0 1 1 -17.104 -12.287" stroke="#3158c3"',
  'd="M-5.989 -3.882A15 15 0 1 1 17.104 12.287" stroke="#f2c94c"'];

test("the installed plugin carries the mark Codex shows for it", async t => {
  const { context, plugin } = await fixture(t);
  await createCodexAdapter().install(context);
  const { interface: face } = JSON.parse(await readFile(
    path.join(plugin, ".codex-plugin", "plugin.json"), "utf8"));
  assert.equal(face.brandColor, "#3158C3");
  for (const field of ["logo", "composerIcon"]) {
    assert.match(face[field] ?? "", /^\.\/assets\/[\w-]+\.svg$/, `${field} names a file inside the plugin`);
    const svg = await readFile(path.join(plugin, face[field]), "utf8");
    for (const arc of MARK_ARCS) assert.equal(svg.includes(arc), true, `${field} draws the linked mark`);
  }
});

test("install is idempotent and leaves the user's own plugin alone", async t => {
  const { context, read, theirs } = await fixture(t);
  const adapter = createCodexAdapter();

  await adapter.install(context);
  const afterFirst = await read();
  await adapter.install(context);

  assert.deepEqual(await read(), afterFirst, "a second install changed the marketplace");
  assert.equal(afterFirst.name, "acc-local");
  // The user's own marketplace is not ACC's to write in.
  assert.deepEqual(await theirs(), EXISTING, "ACC edited the user's marketplace");
});

test("uninstall removes only what ACC owns, twice safely", async t => {
  const { context, read, theirs } = await fixture(t);
  const adapter = createCodexAdapter();
  await adapter.install(context);

  await adapter.uninstall(context);
  await adapter.uninstall(context);

  // ACC's marketplace is ACC's, so it goes entirely - and an empty directory
  // left behind is litter in a home that did not have one.
  await assert.rejects(readdir(path.join(context.home, ".agents", "acc-local")),
    error => error.code === "ENOENT");
  // The user's is not ACC's, and was never written to in the first place.
  assert.deepEqual(await theirs(), EXISTING, "ACC touched the user's marketplace");
});

test("the hooks file wires only events this client actually has", async t => {
  const { context } = await fixture(t);
  await createCodexAdapter().install(context);

  const wired = JSON.parse(await readFile(path.join(context.home, ".agents", "acc-local", "plugins",
    "agents-can-communicate-hooks", "hooks.json"), "utf8"));

  for (const event of Object.keys(wired.hooks)) {
    assert.equal(CODEX_HOOK_EVENTS.includes(event), true,
      `${event} is not in the 0.147.0 hook enum`);
  }
  for (const entries of Object.values(wired.hooks)) {
    for (const entry of entries) {
      for (const hook of entry.hooks) assert.equal(hook.type, "command");
    }
  }
});

test("detect is read-only and reports registration honestly", async t => {
  const { context, read, theirs } = await fixture(t);
  const adapter = createCodexAdapter();

  const before = await adapter.detect(context);
  assert.match(before.diagnostics.join(" "), /not registered/);

  await adapter.install(context);
  const after = await adapter.detect(context);

  assert.match(after.diagnostics.join(" "), /plugin installed in the client's cache/);
  assert.deepEqual(await theirs(), EXISTING, "ACC edited the user's marketplace");
});

test("only capabilities observed in a real session are declared true", () => {
  const { capabilities } = createCodexAdapter();

  // Observed firing on codex-cli 0.147.0; fixtures are in fixtures/.
  assert.equal(capabilities.lifecycle.sessionStart, true);
  assert.equal(capabilities.lifecycle.sessionEnd, true);
  assert.equal(capabilities.guards.beforeWrite, true);
  assert.equal(capabilities.guards.beforeShell, false);

  // Not observed, so not claimed: no subagent ran during the capture.
  assert.equal(capabilities.lifecycle.childSessions, false);
  assert.equal(capabilities.delivery.nextTurn, true);
  // The LocalDaemon transport was captured on ordinary installed Codex clients.
  // A per-session handshake still decides whether a particular receiver can be
  // reached, but the adapter may now offer that captured transport.
  assert.equal(capabilities.delivery.livePush, true);
  assert.equal(capabilities.delivery.replyRoute, false);
});

// Removing the native descriptor, its product anchor, or a backing method must
// make this fail: without all three, ACC cannot safely reuse LocalDaemon.
test("native delivery names the captured LocalDaemon contract and leaves replies unrouted", () => {
  const adapter = createCodexAdapter();
  assert.equal(adapter.nativeDelivery.minimum, "0.152.1");
  assert.deepEqual(adapter.nativeDelivery.anchors, [{ version: "0.152.1",
    protocolContract: "codex-app-server-thread-queue-v1" }]);
  assert.deepEqual(adapter.nativeDelivery.activationKinds, ["native-service"]);
  assert.equal(adapter.nativeDelivery.policySource, "installation-record");
  for (const method of ["probeNativeDelivery", "planNativeActivation", "bindNativeSession",
    "refreshNativeSession", "retireNativeSession", "offerMessage"]) {
    assert.equal(typeof adapter[method], "function", method);
  }
  assert.equal(adapter.capabilities.delivery.replyRoute, false);
  assert.equal(Object.hasOwn(adapter, "routeReply"), false,
    "a CLI reply receipt must not be misrepresented as a native reply route");
});

test("doctor reports the capture and the trust requirement", async t => {
  const { context } = await fixture(t);
  const adapter = createCodexAdapter();
  await adapter.install(context);

  const report = await adapter.doctor(context);

  assert.match(report.diagnostics.join(" "), /captured/);
  assert.match(report.diagnostics.join(" "), /trusted/);
});

test("the guard matches the tools this client actually uses", async t => {
  const { context } = await fixture(t);
  await createCodexAdapter().install(context);
  const wired = JSON.parse(await readFile(path.join(context.home, ".agents", "acc-local", "plugins",
    "agents-can-communicate-hooks", "hooks.json"), "utf8"));

  // Codex names its edit tool apply_patch. A matcher copied from another
  // harness's vocabulary would never fire on a file edit, and the adapter would
  // report edits as guarded while letting every one through.
  const matcher = wired.hooks.PreToolUse[0].matcher;
  assert.match(matcher, /apply_patch/);
  assert.doesNotMatch(matcher, /\bWrite\b|\bEdit\b/);
});

test("real captured payloads normalise without guesswork", async () => {
  const captured = ["SessionStart", "UserPromptSubmit", "PreToolUse", "Stop", "SessionEnd"];
  const kinds = { SessionStart: "sessionStart", UserPromptSubmit: "beforeTurn",
    PreToolUse: "beforeTool", Stop: "turnEnd", SessionEnd: "sessionEnd" };

  for (const event of captured) {
    const payload = JSON.parse(await readFile(new URL(`../fixtures/${event}.json`,
      import.meta.url), "utf8"));
    const normalised = normalizeCodexHook(payload);

    assert.equal(normalised.kind, kinds[event], `${event} normalised wrongly`);
    assert.equal(normalised.sessionId, payload.session_id);
    assert.equal(normalised.cwd, payload.cwd);
    assert.equal(normalised.turnId, payload.turn_id ?? null);
    // Conversation content is dropped by the whitelist, not carried along.
    assert.deepEqual(Object.keys(normalised).sort(),
      ["cwd", "endReason", "kind", "model", "parentSessionId", "permissionMode", "sessionId", "targets", "tool", "turnId"]);
    assert.equal(JSON.stringify(normalised).includes("redacted"), false);
  }
});

test("an unrecognised hook payload is refused rather than guessed", () => {
  // Inventing a session from an unknown shape would attach the wrong session,
  // or a new one on every hook, and would look like it was working.
  assert.throws(() => normalizeCodexHook({ something: "else" }),
    error => error.code === EXIT.DATA);
  assert.throws(() => normalizeCodexHook({ hook_event_name: "SessionStart" }),
    error => error.code === EXIT.DATA && /session id/.test(error.message));
  assert.throws(() => normalizeCodexHook({ hook_event_name: "Imaginary",
    session_id: "s", cwd: "/tmp" }), error => error.code === EXIT.DATA);
});

test("a recognised payload normalises to the shared event shape", () => {
  const normalised = normalizeCodexHook({ hook_event_name: "PreToolUse",
    session_id: "abc-123", cwd: "/tmp/project", tool_name: "Write" });

  assert.deepEqual({ ...normalised, targets: [...normalised.targets] },
    { kind: "beforeTool", sessionId: "abc-123", cwd: "/tmp/project", model: null,
      parentSessionId: null, tool: "Write", targets: [], permissionMode: null, endReason: null,
      turnId: null });
});

test("the write target is read out of the patch body, where this client puts it", async () => {
  // Unlike every other harness, this client's editor takes no path argument:
  // the paths are inside the patch. Reading tool_input.path here would find
  // nothing and leave every edit unguarded while looking correct.
  const payload = JSON.parse(await readFile(
    new URL("../fixtures/PreToolUse.json", import.meta.url), "utf8"));

  assert.deepEqual([...normalizeCodexHook(payload).targets], ["guarded.txt"]);
});

test("a patch touching several files declares all of them", () => {
  const body = ["*** Begin Patch", "*** Update File: src/a.mjs", "+one",
    "*** Add File: src/b.mjs", "+two", "*** Delete File: src/c.mjs",
    "*** Move to: src/d.mjs", "*** End Patch"].join("\n");

  const normalised = normalizeCodexHook({ hook_event_name: "PreToolUse",
    session_id: "s", cwd: "/tmp", tool_name: "apply_patch",
    tool_input: { command: body } });

  // A single call here can touch several files, so a guard that checked only
  // the first would let the rest through.
  assert.deepEqual([...normalised.targets],
    ["src/a.mjs", "src/b.mjs", "src/c.mjs", "src/d.mjs"]);
});

test("the patch's content lines are never read as paths", () => {
  // A `+` line can say anything, including something that looks like a header.
  const body = ["*** Begin Patch", "*** Add File: real.txt",
    "+*** Add File: not-a-path.txt", "*** End Patch"].join("\n");

  const normalised = normalizeCodexHook({ hook_event_name: "PreToolUse",
    session_id: "s", cwd: "/tmp", tool_name: "apply_patch",
    tool_input: { command: body } });

  assert.deepEqual([...normalised.targets], ["real.txt"]);
});

test("a shell call declares the paths it would write", () => {
  // Until 0.1.6 this declared nothing, and a session told to prefer the shell
  // walked through every claim in the workspace. Proven against a live session:
  // `printf ... >> src/parser.mjs` modified a file another agent held.
  const shell = command => normalizeCodexHook({ hook_event_name: "PreToolUse",
    session_id: "s", cwd: "/tmp", tool_name: "shell",
    tool_input: { command } });

  assert.deepEqual([...shell("rm -rf src/").targets], ["src/"]);
  assert.deepEqual([...shell("printf 'x' >> src/parser.mjs").targets], ["src/parser.mjs"]);
});

test("a shell call that only reads still declares nothing", () => {
  const normalised = normalizeCodexHook({ hook_event_name: "PreToolUse",
    session_id: "s", cwd: "/tmp", tool_name: "shell",
    tool_input: { command: "cat src/parser.mjs && npm test" } });

  assert.deepEqual([...normalised.targets], []);
});

test("a patch envelope is read as a patch whichever tool name carries it", () => {
  // Which name a call arrives under is a property of the model's metadata, not
  // of this config, so the shape decides. Reading this envelope as a shell
  // command would find `***` and no paths at all.
  const body = "*** Begin Patch\n*** Update File: real.txt\n+one\n*** End Patch";
  const normalised = normalizeCodexHook({ hook_event_name: "PreToolUse",
    session_id: "s", cwd: "/tmp", tool_name: "shell", tool_input: { command: body } });

  assert.deepEqual([...normalised.targets], ["real.txt"]);
});

const realFixture = fixture;

test("the marketplace entry is written in the shape this client parses", async t => {
  const { context, read } = await realFixture(t);

  await createCodexAdapter().install(context);

  const marketplace = await read();
  // A map here is rejected outright - "invalid type: map, expected a sequence" -
  // and the client then fails to load the whole file, taking the user's own
  // plugins down with it.
  assert.equal(Array.isArray(marketplace.plugins), true);
  const ours = marketplace.plugins.find(entry => entry.name === "agents-can-communicate");
  assert.deepEqual(ours.source, { source: "local", path: "./plugins/agents-can-communicate" });
  // Only ON_INSTALL and ON_USE are accepted; anything else fails validation.
  assert.equal(["ON_INSTALL", "ON_USE"].includes(ours.policy.authentication), true);
  assert.equal(typeof ours.policy.installation, "string");
});

test("ACC's bookkeeping never appears as a plugin", async t => {
  const { context, read } = await realFixture(t);

  await createCodexAdapter().install(context);

  // Ownership used to be recorded as an extra key beside the plugins, which in
  // a sequence becomes a nameless entry the client tries to load.
  for (const entry of (await read()).plugins) {
    assert.equal(typeof entry.name, "string");
    assert.equal(entry.name.startsWith("acc:"), false, `${entry.name} is bookkeeping`);
  }
});

test("uninstall removes our entry and leaves the user's marketplace intact", async t => {
  const { context, theirs } = await realFixture(t);
  const adapter = createCodexAdapter();
  await adapter.install(context);

  await adapter.uninstall(context);

  assert.deepEqual(await theirs(), EXISTING);
  await assert.rejects(readdir(path.join(context.home, ".agents", "acc-local")),
    error => error.code === "ENOENT", "ACC's own marketplace outlived the uninstall");
});

test("install registers the marketplace and enables the plugin", async t => {
  const { context } = await realFixture(t);

  await createCodexAdapter().install(context);

  // Placing files is not installing. Without these two, the client never lists
  // the plugin and no hook ever runs - the install looks successful and does
  // nothing at all.
  const config = await readFile(path.join(context.codexHome, "config.toml"), "utf8");
  assert.match(config, /\[marketplaces\.acc-local\]/);
  assert.match(config, /source_type = "local"/);
  assert.match(config, /\[plugins\."agents-can-communicate@acc-local"\]/);
  assert.match(config, /enabled = true/);
});

test("uninstall takes the config registration back out", async t => {
  const { context } = await realFixture(t);
  const adapter = createCodexAdapter();
  const configFile = path.join(context.codexHome, "config.toml");
  await writeFile(configFile, "model = \"gpt-5\"\n").catch(() => {});
  await mkdir(context.codexHome, { recursive: true });
  await writeFile(configFile, "model = \"gpt-5\"\n");

  await adapter.install(context);
  await adapter.uninstall(context);

  assert.equal(await readFile(configFile, "utf8"), "model = \"gpt-5\"\n");
});

test("detect names the client's own command if the cache is gone", async t => {
  const { context } = await realFixture(t);
  const adapter = createCodexAdapter();
  await adapter.install(context);

  // Publishing, registering and enabling are all necessary and still not
  // sufficient: hooks stay silent unless the plugin is in the client's cache.
  // ACC writes that copy now, so this is the state after someone clears the
  // cache or the client changes where it keeps one - and then the supported
  // command is the answer to name.
  await rm(path.join(context.codexHome, "plugins", "cache"),
    { recursive: true, force: true });

  const said = (await adapter.detect(context)).diagnostics.join(" ");
  assert.match(said, /codex plugin add agents-can-communicate@acc-local/);
  assert.match(said, /not installed/);
});

test("detect reports the plugin as installed once the client has cached it", async t => {
  const { context } = await realFixture(t);
  const adapter = createCodexAdapter();
  await adapter.install(context);

  // What `codex plugin add` leaves behind.
  await mkdir(path.join(context.codexHome, "plugins", "cache", "acc-local",
    "agents-can-communicate", await pluginVersion(CODEX_PLUGIN)), { recursive: true });

  assert.match((await adapter.detect(context)).diagnostics.join(" "),
    /plugin installed in the client's cache/);
});

test("install refuses rather than duplicating a marketplace the user already added", async t => {
  const { context } = await realFixture(t);
  const config = path.join(context.codexHome, "config.toml");
  await mkdir(context.codexHome, { recursive: true });
  // What `codex plugin marketplace add` writes if the user ran it themselves.
  await writeFile(config, '[marketplaces.acc-local]\nsource_type = "local"\n');

  // Appending our block on top produces a duplicate table, and this client then
  // refuses to load the config at all - every plugin the user has stops working.
  await assert.rejects(createCodexAdapter().install(context),
    error => /already registered/.test(error.message));

  assert.equal(await readFile(config, "utf8"),
    '[marketplaces.acc-local]\nsource_type = "local"\n');
});

test("install finishes the job the client's own command would have done", async t => {
  const { context } = await realFixture(t);

  await createCodexAdapter().install(context);

  // `codex plugin add` does exactly one thing: copies the plugin into
  // $CODEX_HOME/plugins/cache/<marketplace>/<plugin>/<version>. Nothing else
  // changes - not config.toml, not anything under HOME - and all three path
  // components are ACC's own. Verified on 0.147.0 by diffing the home around
  // the command, and by running a real session against a cache ACC wrote:
  // all five hooks fired.
  const cache = path.join(context.codexHome, "plugins", "cache", "acc-local");
  const version = await pluginVersion(CODEX_PLUGIN);
  assert.deepEqual((await readdir(path.join(cache, "agents-can-communicate", version))).sort(),
    [".codex-plugin", "acc-cli.sh", "assets", "skills"].sort());
  assert.deepEqual((await readdir(path.join(cache, "agents-can-communicate-hooks", version))).sort(),
    [".codex-plugin", "acc-hook.sh", "hooks.json"].sort());
});

test("the cached copy carries the same absolute hook command", async t => {
  const { context } = await realFixture(t);

  await createCodexAdapter().install(context);

  // The client runs the cached copy, not the published one. A command relative
  // to the bundle would not survive the copy; an absolute one does, which is
  // the whole reason the shim is written with absolute paths.
  const cached = JSON.parse(await readFile(path.join(context.codexHome, "plugins",
    "cache", "acc-local", "agents-can-communicate-hooks", await pluginVersion(CODEX_PLUGIN),
  "hooks.json"), "utf8"));
  const command = Object.values(cached.hooks)[0][0].hooks[0].command;
  const executable = command.match(/^sh (['"])(.*?)\1 /)[2];
  assert.equal(path.isAbsolute(executable), true, `relative command: ${command}`);
});

test("the installed hook command preserves literal metacharacters and exports its data home",
  { skip: process.platform === "win32"
    && "runs the POSIX form through sh; the next test holds Windows' answer for such a path" },
  async t => {
    const base = await realpath(await mkdtemp(path.join(tmpdir(), "acc-codex-command-")));
    t.after(() => removeFixture(base));
    const home = path.join(base, "space ' $() `printf tick`");
    const dataHome = path.join(base, "data space ' $() `literal`");
    const node = path.join(base, "node");
    const runner = path.join(base, "acc-hook.mjs");
    await mkdir(home, { recursive: true });
    await writeFile(node, '#!/bin/sh\nprintf "%s\\n" "$ACC_DATA_HOME"\n');
    await chmod(node, 0o755);
    await writeFile(runner, "// runner fixture\n");

    // POSIX quoting is what this checks; Windows refuses such a path outright.
    const context = { home, codexHome: path.join(home, ".codex"), dataHome, node, runner,
      hostPlatform: POSIX_FORM };
    await createCodexAdapter().install(context);
    const cached = JSON.parse(await readFile(path.join(context.codexHome, "plugins", "cache",
      "acc-local", "agents-can-communicate-hooks", await pluginVersion(CODEX_PLUGIN), "hooks.json"),
    "utf8"));
    const command = Object.values(cached.hooks)[0][0].hooks[0].command;

    const result = await run("sh", ["-c", command], { env: { PATH: "/usr/bin:/bin" } });
    assert.equal(result.stdout, `${dataHome}\n`);
    const skill = await readFile(path.join(context.codexHome, "plugins", "cache", "acc-local",
      "agents-can-communicate", await pluginVersion(CODEX_PLUGIN), "skills", "acc", "SKILL.md"), "utf8");
    const skillCommand = skill.match(/```bash\n([\s\S]*?)\n```/)[1];
    const skillRun = await run("sh", ["-c", skillCommand], { env: { PATH: "/usr/bin:/bin" } });
    assert.equal(skillRun.stdout, `${dataHome}\n`,
      "the installed skill must reach the same data home without daemon environment exports");
  });

// PowerShell expands `$` and a backtick inside the double-quoted form Codex runs
// on Windows, so ACC refuses such a path there by name rather than install a
// hook that would run somewhere else.
test("on Windows a home PowerShell would expand is refused, by name", async t => {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "acc-codex-command-")));
  t.after(() => removeFixture(base));
  const home = path.join(base, "space $() `printf tick`");
  await mkdir(home, { recursive: true });
  const runner = path.join(base, "acc-hook.mjs");
  await writeFile(runner, "// runner fixture\n");
  const context = { home, codexHome: path.join(home, ".codex"), dataHome: path.join(base, "data"),
    node: process.execPath, runner, hostPlatform: "win32" };

  await assert.rejects(createCodexAdapter().install(context),
    error => /a Windows shell would expand it/.test(error.message) && error.message.includes(home));
});

test("detect reports the plugin as installed straight after install", async t => {
  const { context } = await realFixture(t);
  const adapter = createCodexAdapter();

  await adapter.install(context);

  // No remaining manual step to name.
  const said = (await adapter.detect(context)).diagnostics.join(" ");
  assert.match(said, /plugin installed in the client's cache/);
  assert.doesNotMatch(said, /codex plugin add/);
});

test("uninstall removes the cached copy too", async t => {
  const { context } = await realFixture(t);
  const adapter = createCodexAdapter();
  await adapter.install(context);

  await adapter.uninstall(context);

  await assert.rejects(readdir(path.join(context.codexHome, "plugins", "cache",
    "acc-local")), error => error.code === "ENOENT");
});

test("context injection is declared, because it was finally observed", () => {
  const { capabilities } = createCodexAdapter();

  // Previously false with the honest reason "never seen reaching the model".
  // It has now been seen: a UserPromptSubmit hook's stdout arrives as a
  // `developer` role message in the request to the model, unwrapped. Verified
  // on 0.147.0 against a local stand-in endpoint that records the wire.
  assert.equal(capabilities.context.beforeTurnInjection, true);
});

test("injection is plain text, because this client wraps nothing", () => {
  // No envelope of any kind: whatever the hook prints becomes the message.
  // Only a turn that also carries a notice for the user prints JSON; see
  // embedded-notice.test.mjs.
  assert.deepEqual(injectOutcome("2 peers"),
    { stdout: "2 peers", stderr: "", exitCode: 0 });
  assert.deepEqual(injectOutcome(""), { stdout: "", stderr: "", exitCode: 0 });
});

/**
 * The name in the manifest, and the cache it is not allowed to own.
 *
 * This client discovers a marketplace at the agents home without any config
 * entry at all, and forms plugin ids and cache paths from whatever that
 * manifest calls itself. ACC used its own name for all three, so on a machine
 * that already had a marketplace here the id it enabled was one the client
 * never forms - `codex plugin list` said `not installed` while `acc install`
 * said it had worked. Measured against Codex 0.147.0.
 */
test("ACC registers a marketplace of its own, not the user's", async t => {
  const { context, theirs } = await fixture(t);
  await createCodexAdapter().install(context);

  const config = await readFile(path.join(context.codexHome, "config.toml"), "utf8");
  assert.match(config, /\[marketplaces\.acc-local\]/);
  assert.match(config, /\[plugins\."agents-can-communicate@acc-local"\]/);
  // The root it names is ACC's own, inside the agents home rather than at the
  // top of it: this client resolves a manifest entry against the root, so
  // joining the user's marketplace would put ACC's tree in `~/plugins/`.
  // Either separator; a Windows path is TOML-escaped, `\\`.
  assert.match(config, /source = "[^"]*(?:\/|\\\\)\.agents(?:\/|\\\\)acc-local"/);

  // Which is the whole point: the marketplace this client discovers by itself
  // is the user's, named by its own manifest. ACC merged into it and then
  // enabled `…@acc-local`, an id this client never forms - so `acc install`
  // reported success and `codex plugin list` said `not installed`.
  assert.deepEqual(await theirs(), EXISTING);
});

test("uninstall removes ACC's own copy and nothing it did not put there", async t => {
  const { context } = await fixture(t);
  await createCodexAdapter().install(context);
  const root = path.join(context.codexHome, "plugins", "cache", "acc-local");
  // Something that is not ACC's, inside ACC's own cache directory. Neither the
  // plugin removal nor the empty-directory cleanup may reach it. This is the
  // shape of what actually happened on a real machine while ACC shared the
  // marketplace's cache root: it removed the root and took a plugin the user
  // had installed themselves.
  const theirs = path.join(root, "not-ours");
  await mkdir(theirs, { recursive: true });
  await writeFile(path.join(theirs, "marker"), "theirs\n");

  await createCodexAdapter().uninstall(context);

  assert.equal(await readFile(path.join(theirs, "marker"), "utf8"), "theirs\n",
    "uninstall reached past its own directory");
  await assert.rejects(readdir(path.join(root, "agents-can-communicate")),
    error => error.code === "ENOENT", "ACC left its own copy behind");
});

test("a marketplace ACC creates itself is still its own", async t => {
  // Nothing here before ACC: it writes the manifest, names it, and the id and
  // the cache follow that name.
  const home = await realpath(await mkdtemp(path.join(tmpdir(), "acc-codex-fresh-")));
  t.after(() => removeFixture(home));
  const context = { home, codexHome: path.join(home, ".codex") };

  await createCodexAdapter().install(context);

  const config = await readFile(path.join(context.codexHome, "config.toml"), "utf8");
  assert.match(config, /\[marketplaces\.acc-local\]/);
  assert.match(config, /\[plugins\."agents-can-communicate@acc-local"\]/);
  assert.match(config, /\[plugins\."agents-can-communicate-hooks@acc-local"\]/);
  assert.deepEqual((await readdir(path.join(context.codexHome, "plugins", "cache",
    "acc-local"))).sort(), ["agents-can-communicate", "agents-can-communicate-hooks"]);
});

/**
 * The table that lets an agent here record anything.
 *
 * This client sandboxes the shell commands a model runs to the workspace, and
 * ACC keeps its state outside every workspace on purpose. So an agent could
 * read the roster and write nothing: `acc claim`, `acc work` and `acc message`
 * all failed with `EPERM ... locks/writer.lock`. Measured with `codex exec`,
 * which is how an agent actually runs, and again after the fix - the same
 * command, no flags, exit 0.
 */
const configOf = context =>
  readFile(path.join(context.codexHome, "config.toml"), "utf8");

test("the state directory is declared writable, or agents here cannot record", async t => {
  const { context } = await fixture(t);
  const stateRoot = path.join(context.home, "state", "acc");

  await createCodexAdapter().install({ ...context, stateRoot });

  const config = await configOf(context);
  assert.match(config, /\[sandbox_workspace_write\]/);
  assert.match(config, new RegExp(`writable_roots = \\[".*${
    stateRoot.split(path.sep).at(-2)}.*"\\]`));
});

test("a config that sets its own sandbox is not written over", async t => {
  const { context } = await fixture(t);
  const config = path.join(context.codexHome, "config.toml");
  await mkdir(context.codexHome, { recursive: true });
  // Theirs, and declaring the table twice is what makes this client refuse the
  // whole config - so the diagnostic says what to add rather than adding it.
  await writeFile(config, "[sandbox_workspace_write]\nwritable_roots = [\"/tmp/theirs\"]\n");
  const stateRoot = path.join(context.home, "state", "acc");

  const result = await createCodexAdapter().install({ ...context, stateRoot });

  const text = await readFile(config, "utf8");
  assert.equal((text.match(/\[sandbox_workspace_write\]/g) ?? []).length, 1,
    "the table is declared twice, which this client refuses to load at all");
  assert.match(text, /writable_roots = \["\/tmp\/theirs"\]/);
  assert.ok(result.needsAction.some(line => line.includes("writable_roots")
    && line.includes(stateRoot) && line.includes(config)),
  "the existing sandbox's access check was not exposed as an operator action");
});

test("uninstall takes the sandbox declaration back out", async t => {
  const { context } = await fixture(t);
  const adapter = createCodexAdapter();
  await adapter.install({ ...context, stateRoot: path.join(context.home, "state", "acc") });

  await adapter.uninstall(context);

  assert.doesNotMatch(await configOf(context).catch(() => ""), /sandbox_workspace_write/);
});

test("without a state directory nothing is declared", async t => {
  const { context } = await fixture(t);
  // An older caller, or one that has no state of its own to name. Writing an
  // empty `writable_roots` would be worse than writing nothing.
  await createCodexAdapter().install(context);

  assert.doesNotMatch(await configOf(context), /sandbox_workspace_write/);
});

test("every spelling of that table counts as the user's", async t => {
  // TOML says the same thing four ways. Missing one means ACC appends a second
  // declaration, and this client refuses the whole config over a duplicate -
  // which is the failure the check exists to prevent, arriving through the
  // check itself.
  for (const declaration of [
    "[sandbox_workspace_write]\nwritable_roots = [\"/tmp/theirs\"]\n",
    "[sandbox_workspace_write.nested]\nx = 1\n",
    "sandbox_workspace_write.writable_roots = [\"/tmp/theirs\"]\n",
    "sandbox_workspace_write = { writable_roots = [\"/tmp/theirs\"] }\n",
  ]) {
    const { context } = await fixture(t);
    const config = path.join(context.codexHome, "config.toml");
    await mkdir(context.codexHome, { recursive: true });
    await writeFile(config, declaration);

    await createCodexAdapter().install({ ...context,
      stateRoot: path.join(context.home, "state", "acc") });

    const text = await readFile(config, "utf8");
    assert.equal((text.match(/sandbox_workspace_write/g) ?? []).length, 1,
      `declared twice for:\n${declaration}`);
  }
});

/**
 * What an upgrade leaves in the cache.
 *
 * This client pins one `installPath` per plugin and a session reads it once, so
 * the directory an upgrade moves off is still the one every open session fires
 * its hooks from. An upgrade names it; anything older than it is litter.
 */
test("an upgrade keeps the version it wrote and the one it moved off", async t => {
  const { context } = await realFixture(t);
  const version = await pluginVersion(CODEX_PLUGIN);
  const cache = path.join(context.codexHome, "plugins", "cache", "acc-local",
    "agents-can-communicate");
  for (const old of ["0.0.1", "0.0.2"]) {
    await mkdir(path.join(cache, old), { recursive: true });
  }

  await createCodexAdapter().install({ ...context, keepPreviousVersion: "0.0.2" });

  assert.deepEqual((await readdir(cache)).sort(), ["0.0.2", version].sort());
});

test("an install with no previous version to hold leaves one copy", async t => {
  const { context } = await realFixture(t);
  const version = await pluginVersion(CODEX_PLUGIN);
  const cache = path.join(context.codexHome, "plugins", "cache", "acc-local",
    "agents-can-communicate");
  await mkdir(path.join(cache, "0.0.1"), { recursive: true });

  await createCodexAdapter().install({ ...context, keepPreviousVersion: null });

  assert.deepEqual(await readdir(cache), [version]);
});

// Codex runs a hook's `commandWindows` on Windows, through PowerShell, which
// has no `sh`: the pinned node runs the Node shim there.
test("windows: each hook carries a PowerShell commandWindows beside a portable command", async t => {
  const { context, hooks: plugin } = await fixture(t);
  const { installCodexPlugin } = await import("../src/install.mjs");
  const runner = path.join(context.home, "acc-hook.mjs");
  await writeFile(runner, "");
  await installCodexPlugin({ ...context, runner, cli: runner, node: "C:\\Program Files\\nodejs\\node.exe",
    hostPlatform: "win32" });
  assert.equal((await readdir(plugin)).includes("acc-hook.mjs"), true);
  const hooks = JSON.parse(await readFile(path.join(plugin, "hooks.json"), "utf8")).hooks;
  const shim = path.join(plugin, "acc-hook.mjs");
  for (const [event, groups] of Object.entries(hooks)) {
    for (const hook of groups.flatMap(group => group.hooks)) {
      const kind = hook.command.split(" ").pop();
      assert.equal(hook.commandWindows,
        `& 'C:\\Program Files\\nodejs\\node.exe' '${shim}' ${kind}; exit $LASTEXITCODE`, event);
      assert.equal(hook.command, `node "${shim.replaceAll("\\", "/")}" ${kind}`, event);
    }
  }
});
