import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createCodexAdapter } from "../src/adapter.mjs";
import { applyPlan, detectInstallation, planInstallation } from "@agents-can-communicate/installer";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

async function fixture(t, before = "") {
  const home = await mkdtemp(path.join(tmpdir(), "acc-codex-permissions-"));
  t.after(() => removeFixture(home));
  const codexHome = path.join(home, ".codex");
  await mkdir(codexHome);
  const file = path.join(codexHome, "config.toml");
  await writeFile(file, before);
  const context = { home, codexHome, dataHome: path.join(home, "data"),
    stateRoot: path.join(home, "data", "acc"), node: process.execPath,
    runner: fileURLToPath(new URL("../../../bin/acc-hook.mjs", import.meta.url)),
    cli: fileURLToPath(new URL("../../../bin/acc.mjs", import.meta.url)),
    clientVersion: "0.153.4", platform: "darwin-arm64", requestedLivePolicy: "actionable",
    livePolicy: "off", env: {} };
  return { context, file, read: () => readFile(file, "utf8"), adapter: createCodexAdapter() };
}

test("consent configures outbound permissions even before the daemon is available", async t => {
  const f = await fixture(t, 'model = "user-model"\n[features]\nother_feature = true\n');
  await f.adapter.install(f.context);
  const source = await f.read();
  assert.match(source, /^default_permissions = "acc-workspace"$/m);
  assert.match(source, /^network_proxy = true$/m);
  assert.equal((source.match(/^\[features\]$/gm) ?? []).length, 1);
  assert.match(source, /^\[permissions\.acc-workspace\]$/m);
  assert.match(source, /^extends = ":workspace"$/m);
  assert.ok(source.includes(`${JSON.stringify(f.context.stateRoot)} = "write"`));
  // Spelled as the kernel resolves the existing Codex home (macOS keeps temporary
  // directories behind the /var -> /private/var link); the socket keeps its name.
  assert.ok(source.includes(`${JSON.stringify(path.join(realpathSync.native(f.context.codexHome),
    "app-server-control", "app-server-control.sock"))} = "allow"`));
  assert.doesNotMatch(source, /^\[sandbox_workspace_write\]$/m);
  assert.match(source, /model = "user-model"/);
  assert.match(source, /other_feature = true/);
});

test("reinstall is stable and uninstall restores pre-existing default configuration", async t => {
  const before = '# user preference\nmodel = "user-model"\n[features]\nnetwork_proxy = false\nother_feature = true\n';
  const f = await fixture(t, before);
  await f.adapter.install(f.context);
  const first = await f.read();
  assert.match(first, /default_permissions = "acc-workspace"/);
  await f.adapter.install(f.context);
  assert.equal(await f.read(), first);
  await f.adapter.uninstall(f.context);
  assert.equal(await f.read(), before);
});

test("explicit off retains previously approved ACC outgoing grants and uninstall restores bytes", async t => {
  const before = 'model = "user-model"\n';
  const f = await fixture(t, before);
  await f.adapter.install(f.context);
  assert.match(await f.read(), /default_permissions = "acc-workspace"/);
  await f.adapter.install({ ...f.context, requestedLivePolicy: "off", livePolicy: "off" });
  assert.match(await f.read(), /default_permissions = "acc-workspace"/);
  assert.match(await f.read(), /network_proxy = true/);
  await f.adapter.uninstall(f.context);
  assert.equal(await f.read(), before);
});

test("fresh off creates no live socket grants", async t => {
  const f = await fixture(t);
  await f.adapter.install({ ...f.context, requestedLivePolicy: "off", livePolicy: "off" });
  assert.doesNotMatch(await f.read(), /acc-workspace|network_proxy|unix_sockets/);
});

test("off keeps a foreign custom permission policy byte-identical", async t => {
  const before = 'default_permissions = "team"\n[permissions.team]\nextends = ":workspace"\n';
  const f = await fixture(t, before);
  await f.adapter.install({ ...f.context, requestedLivePolicy: "off", livePolicy: "off" });
  assert.ok((await f.read()).startsWith(before));
  assert.equal((await f.read()).slice(0, before.length), before);
});

test("an ACC-only legacy sandbox is migrated and restored without losing its bytes", async t => {
  const f = await fixture(t);
  const before = 'sandbox_mode = "workspace-write"\n[features]\nother_feature = true\n'
    + `[sandbox_workspace_write]\nwritable_roots = [${JSON.stringify(f.context.stateRoot)}]\n`;
  await writeFile(f.file, before);
  await f.adapter.install(f.context);
  assert.doesNotMatch(await f.read(), /^sandbox_mode\s*=|^\[sandbox_workspace_write\]/m);
  assert.match(await f.read(), /default_permissions = "acc-workspace"/);
  await f.adapter.uninstall(f.context);
  assert.equal(await f.read(), before);
});

test("custom permission profiles are preserved and do not acquire an incompatible legacy sandbox", async t => {
  const before = 'default_permissions = "team"\n[permissions.team]\nextends = ":workspace"\n'
    + '[permissions.team.filesystem]\n"/secrets" = "deny"\n';
  const f = await fixture(t, before);
  const installed = await f.adapter.install(f.context);
  assert.ok((await f.read()).startsWith(before));
  assert.doesNotMatch(await f.read(), /sandbox_workspace_write|permissions\.acc-workspace/);
  assert.ok(installed.needsAction.some(line => /outgoing|outbound/i.test(line)
    && line.includes(f.file)), "the operator must see that outgoing access is still unverified");
  await f.adapter.uninstall(f.context);
  assert.equal(await f.read(), before);
});

test("customized generated permissions retain their proxy and selection on uninstall", async t => {
  const f = await fixture(t);
  await f.adapter.install(f.context);
  const original = await f.read();
  assert.match(original, /extends = ":workspace"/);
  await writeFile(f.file, original.replace('extends = ":workspace"',
    'extends = ":workspace"\ndescription = "user customization"'));
  const result = await f.adapter.uninstall(f.context);
  const retained = await f.read();
  assert.match(retained, /default_permissions = "acc-workspace"/);
  assert.match(retained, /network_proxy = true/);
  assert.match(retained, /user customization/);
  assert.ok(result.diagnostics.some(line => /kept|preserved/.test(line) && /permission/.test(line)));
});

test("unknown or older clients do not receive unverified security settings", async t => {
  for (const change of [{ clientVersion: null }, { clientVersion: "0.152.1" }, { clientVersion: "0.153.3-rc.1" }]) {
    const f = await fixture(t);
    const result = await f.adapter.install({ ...f.context, ...change });
    assert.doesNotMatch(await f.read(), /default_permissions|network_proxy/);
    assert.ok(result.needsAction.some(line => /outgoing|outbound/.test(line)));
  }
});

// The permissions capture was taken on darwin-arm64 and reads the same on any
// host; a prerelease at or above the minimum is judged by its triple.
test("outgoing permissions are written on a platform the captures never named", async t => {
  for (const change of [{ platform: "linux-x64" }, { platform: "darwin-x64" },
    { platform: "linux-x64", clientVersion: "0.154.0-beta.2" }]) {
    const f = await fixture(t);
    await f.adapter.install({ ...f.context, ...change });
    assert.match(await f.read(), /default_permissions = "acc-workspace"/, JSON.stringify(change));
    assert.match(await f.read(), /network_proxy = true/, JSON.stringify(change));
  }
});

test("detected version and platform reach applied permissions and subsequent diagnosis", async t => {
  const f = await fixture(t);
  const { clientVersion: _version, platform: _platform, ...context } = f.context;
  const detect = () => detectInstallation({ adapters: [f.adapter], context,
    platform: "darwin-arm64", pathEnv: "", probe: async () => "codex-cli 0.153.4" });
  const detected = await detect();
  const plan = planInstallation({ adapters: [f.adapter], context, detected,
    deliveryByAdapter: { codex: "actionable" } });
  const result = await applyPlan({ adapters: [f.adapter], context, plan, dataHome: context.dataHome });
  assert.deepEqual(result.failed, []);
  assert.match(await f.read(), /default_permissions = "acc-workspace"/);
  const after = await detect();
  assert.equal(after[0].outgoingDelivery.state, "configured");
});

// Issue #213: the receivers reach the profile through install, and detection
// holds the profile to the same list - one more receiver makes it unverified.
test("install allows, and detection requires, every socket ACC delivers to", async t => {
  const f = await fixture(t);
  const inbox = path.join(f.context.home, "cc-socks");
  const other = path.join(f.context.home, "other-receiver");
  await f.adapter.install({ ...f.context, receiverSockets: [inbox] });
  const granted = path.join(realpathSync.native(f.context.home), "cc-socks");
  assert.ok((await f.read()).includes(`${JSON.stringify(granted)} = "allow"`));
  const detected = await f.adapter.detect({ ...f.context, receiverSockets: [inbox] });
  assert.equal(detected.outgoingDelivery.state, "configured");
  const wider = await f.adapter.detect({ ...f.context, receiverSockets: [inbox, other] });
  assert.equal(wider.outgoingDelivery.state, "unverified");
  assert.ok(wider.needsAction.some(line => line.includes("other-receiver")
    && line.includes("run acc install --adapter codex")), wider.needsAction.join("\n"));
});

// Codex 0.164.0 runs what ACC's rules file allows outside the sandbox, so new
// chats keep their usual mode and ACC's profile is only available (#329).
const NO_RULE = process.platform === "win32" && "ACC writes no Codex rules file on Windows";

test("install on a rule-capable Codex leaves new chats in Codex's own mode", { skip: NO_RULE }, async t => {
  const f = await fixture(t, 'model = "user-model"\n');
  const context = { ...f.context, clientVersion: "0.164.0" };
  await f.adapter.install(context);
  const source = await f.read();

  assert.match(source, /^default_permissions = ":workspace"$/m);
  assert.doesNotMatch(source, /^default_permissions = "acc-workspace"$/m);
  assert.match(source, /^\[permissions\.acc-workspace\]$/m);
  const detected = await f.adapter.detect(context);
  assert.equal(detected.outgoingDelivery.state, "configured");
  assert.match(detected.outgoingDelivery.diagnostic, /rules file/);
});

test("a rules file ACC cannot use keeps ACC's profile selected", async t => {
  const f = await fixture(t, 'model = "user-model"\n');
  const rules = path.join(f.context.codexHome, "rules", "agents-can-communicate.rules");
  await mkdir(path.dirname(rules), { recursive: true });
  await writeFile(rules, "# someone else's rules\n");
  await f.adapter.install({ ...f.context, clientVersion: "0.164.0" });

  assert.match(await f.read(), /^default_permissions = "acc-workspace"$/m);
});

test("the install preview describes what a rule-capable install will do", { skip: NO_RULE }, async t => {
  const f = await fixture(t, 'model = "user-model"\n');
  const detected = await f.adapter.detect({ ...f.context, clientVersion: "0.164.0" });

  assert.match(detected.outgoingDelivery.setup, /rules file allows participant commands where Codex honors it/);
  assert.match(detected.outgoingDelivery.setup, /runtime approval remains unverified/);
  assert.doesNotMatch(detected.outgoingDelivery.setup, /default workspace settings gain/);
});

test("on Windows, where ACC writes no rules file, new chats still open in ACC's profile",
  { skip: process.platform !== "win32" && "runs on a Windows host only" }, async t => {
  const f = await fixture(t, 'model = "user-model"\n');
  await f.adapter.install({ ...f.context, clientVersion: "0.164.0" });

  assert.match(await f.read(), /^default_permissions = "acc-workspace"$/m);
});
