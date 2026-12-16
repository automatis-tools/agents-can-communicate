import { fakeAgy } from "../../packages/adapter-antigravity/test/fake-agy.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile }
  from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { ALL_ADAPTERS, clientContext } from "@agents-can-communicate/cli";
import { removeFixture } from "../helpers/fixture-cleanup.mjs";

/**
 * Every client's home, put back exactly as it was found.
 *
 * The installer edits configuration for four other tools. Two of them were held
 * to this - Kimi by `installer.test.mjs`, Claude Code after it was caught
 * leaving a one-byte difference in a file it had only borrowed - and the other
 * two were not held to it at all.
 *
 * The user's settings are the asset here. A tool that edits them has to be able
 * to prove it can put them back, for every client it touches and not only the
 * ones someone happened to write a test for.
 */
const digest = async file => createHash("sha256").update(await readFile(file)).digest("hex");

/** Every file under a directory, with its digest. Missing directory reads empty. */
async function fingerprint(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
    .catch(error => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
  const files = new Map();
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath ?? entry.path, entry.name);
    files.set(path.relative(root, file), await digest(file));
  }
  return files;
}

/**
 * A home that already looks lived in.
 *
 * An empty home proves the weakest version of this: everything ACC wrote can be
 * deleted outright and the result is still "as found". These are the files
 * uninstall has to leave alone while removing its own from beside them.
 */
async function livedIn(t) {
  const home = await realpath(await mkdtemp(path.join(tmpdir(), "acc-restore-")));
  t.after(() => removeFixture(home));

  const write = async (relative, content) => {
    const file = path.join(home, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  };
  await write(".codex/config.toml",
    'model = "o3"\n\n[model_providers.mine]\nname = "mine"\n');
  // Written the way these clients write their own files - two-space JSON - so
  // that "as found" is a standard about the files a user will actually have.
  // ACC re-emits what it edits, so a hand-compacted object comes back expanded:
  // every value survives and the whitespace does not. Recorded as a limitation
  // rather than asserted here, where it would only be testing the fixture.
  const clientJson = value => JSON.stringify(value, null, 2);
  await write(".agents/plugins/marketplace.json",
    clientJson({ plugins: [{ name: "their-plugin", source: "./x" }] }));
  await write(".gemini/settings.json",
    clientJson({ theme: "Dracula", extensions: { "their-extension": true } }));
  await write(".gemini/extensions/their-extension/gemini-extension.json",
    clientJson({ name: "x" }));
  await write(".claude/settings.json",
    clientJson({ enabledPlugins: { "their-plugin@their-market": true } }));
  await write(".kimi-code/config.toml", 'default_model = "k3"\n');
  await write(".grok/hooks/other.json", clientJson({ hooks: { SessionStart: [] } }));
  return home;
}

for (const adapterId of ["codex", "claude_code", "gemini_cli", "grok", "kimi", "pi"]) {
  test(`${adapterId}: install then uninstall leaves the home as it was found`, async t => {
    const home = await livedIn(t);
    const adapter = ALL_ADAPTERS().find(item => item.id === adapterId);
    const before = await fingerprint(home);

    await adapter.install(clientContext(home));
    const during = await fingerprint(home);
    assert.notDeepEqual([...during.keys()].sort(), [...before.keys()].sort(),
      "the install wrote nothing, so this proves nothing about removing it");

    await adapter.uninstall(clientContext(home));
    const after = await fingerprint(home);

    const changed = [...before]
      .filter(([file, hash]) => after.get(file) !== hash)
      .map(([file]) => file);
    const left = [...after.keys()].filter(file => !before.has(file));
    assert.deepEqual(changed, [], `${adapterId} did not restore: ${changed.join(", ")}`);
    assert.deepEqual(left, [], `${adapterId} left files behind: ${left.join(", ")}`);
  });

  test(`${adapterId}: installing twice is the same as installing once`, async t => {
    const home = await livedIn(t);
    const adapter = ALL_ADAPTERS().find(item => item.id === adapterId);

    await adapter.install(clientContext(home));
    const once = await fingerprint(home);
    await adapter.install(clientContext(home));
    const twice = await fingerprint(home);

    // A second install that appends rather than replaces is how a client ends
    // up registering the same hook twice and firing it twice per event - which
    // Gemini did, and which showed up as `2 succeeded, 1 failed` on every event.
    const differing = [...twice].filter(([file, hash]) => once.get(file) !== hash)
      .map(([file]) => file);
    assert.deepEqual(differing, [],
      `${adapterId} writes something different the second time: ${differing.join(", ")}`);
  });
}

/**
 * A home that had none of these files to begin with.
 *
 * The fixture above seeds every config, so the branch where ACC *creates* one
 * was never taken. In a home that starts empty, install and uninstall left four
 * files behind - two of them empty, one a marketplace manifest naming ACC's own
 * marketplace. Two registries had already been fixed for exactly this; the
 * instance was fixed and the shape was not, so this checks both fixtures.
 */
test("a home that had nothing is left with nothing", async t => {
  const antigravityRegistered = config => ["SessionStart", "PreInvocation", "Stop"]
    .every(event => config.acc?.[event]?.some(action =>
      action.type === "command" && typeof action.command === "string" && action.command.length > 0));
  // Literal client paths and registrations, independent of installer reports.
  // A newly supported adapter must gain an explicit install proof here.
  const expectedArtifacts = {
    "codex/global": [".agents/acc-local/.agents/plugins/marketplace.json",
      config => config.plugins?.some(plugin => plugin.name === "agents-can-communicate")],
    "claude_code/global": [".claude/settings.json",
      config => config.enabledPlugins?.["agents-can-communicate@acc-local"] === true],
    "gemini_cli/global": [".gemini/extensions/agents-can-communicate/gemini-extension.json",
      config => config.name === "agents-can-communicate"],
    "grok/global": [".grok/hooks/acc.json",
      config => config.hooks?.SessionStart?.some(entry => entry.hooks?.some(hook =>
        hook.type === "command" && typeof hook.command === "string" && hook.command.length > 0))],
    "kimi/global": [".kimi-code/plugins/installed.json",
      config => config.plugins?.some(plugin => plugin.id === "agents-can-communicate")],
    "pi/global": [".pi/agent/extensions/agents-can-communicate/package.json",
      config => config.name === "agents-can-communicate-pi"],
    "antigravity/global": [".gemini/config/hooks.json", antigravityRegistered],
    "antigravity/workspace": ["project/.agents/hooks.json", antigravityRegistered],
  };

  // Every client once; both registration locations for Antigravity. Each case
  // starts empty and must restore itself before the next case can run.
  for (const adapter of ALL_ADAPTERS()) {
    const locations = adapter.id === "antigravity" ? ["global", "workspace"] : ["global"];
    for (const location of locations) {
      const label = `${adapter.id}/${location}`;
      await t.test(`${label}: install then uninstall restores its empty home`, async t => {
        assert.ok(Object.hasOwn(expectedArtifacts, label),
          `${label} needs an explicit expected install artifact`);
        const temporaryHome = await mkdtemp(path.join(tmpdir(), "acc-empty-"));
        t.after(() => removeFixture(temporaryHome));
        const home = await realpath(temporaryHome);
        const context = clientContext(home, undefined,
          { env: { ACC_ANTIGRAVITY_HOOKS: location }, cwd: path.join(home, "project") });
        // The same stand-in agy serves this case's install and uninstall.
        const agy = fakeAgy();
        await adapter.install({ ...context, runAgy: agy.run,
          probeHooks: async () => ({ hooks: [{ name: "acc",
            enabled: true, actions: ["SessionStart", "PreInvocation", "Stop"]
              .map(event => ({ event })) }] }) });

        const [relative, isInstalled] = expectedArtifacts[label];
        const installed = await readFile(path.join(home, relative), "utf8")
          .catch(error => { throw new Error(`${label} install artifact ${relative}: ${error.message}`,
            { cause: error }); });
        assert.ok(isInstalled(JSON.parse(installed)),
          `${label} did not register its install in ${relative}`);

        await adapter.uninstall({ ...context, runAgy: agy.run });
        const left = [...(await fingerprint(home)).keys()].sort();
        assert.deepEqual(left, [],
          `${label} left files in its initially empty home: ${left.join(", ")}`);
      });
    }
  }
});

test("a file with anything of the user's in it is not removed as empty", async t => {
  const { blankJson, blankText } = await import("@agents-can-communicate/adapter-sdk");

  // The rule is "nothing left", not "nothing ACC recognises". A key the user
  // added, a value in a container, a line of TOML - any of them means the file
  // is theirs and stays.
  assert.equal(blankText("   \n "), true);
  assert.equal(blankText('model = "o3"\n'), false);
  assert.equal(blankJson()("{}"), true);
  assert.equal(blankJson()('{ "enabledPlugins": {} }'), true);
  assert.equal(blankJson()('{ "enabledPlugins": { "theirs": true } }'), false);
  assert.equal(blankJson()('{ "theme": "Dracula" }'), false);
  assert.equal(blankJson(["name"])('{ "name": "acc-local", "plugins": [] }'), true);
  assert.equal(blankJson(["name"])('{ "name": "acc-local", "plugins": [{ "x": 1 }] }'), false);
});

/**
 * The style is read from the file, so every style a file can be in has to
 * survive being read and written back. Counting the indent characters instead
 * of keeping them turned one tab into one space and reformatted every line of a
 * file this exists to leave alone.
 */
test("a foreign file keeps its own formatting, whatever that is", async t => {
  const { formatJsonAs, jsonStyleOf } = await import("@agents-can-communicate/adapter-sdk");
  const shapes = {
    "tab indented": "{\n\t\"a\": 1\n}",
    "two spaces": "{\n  \"a\": 1\n}",
    "four spaces, trailing newline": "{\n    \"a\": 1\n}\n",
    "all on one line": "{\"a\":1}",
    "one line, trailing newline": "{\"a\":1}\n",
    "empty": "{}",
  };

  for (const [label, text] of Object.entries(shapes)) {
    const written = formatJsonAs(JSON.parse(text), jsonStyleOf(text));
    assert.equal(written, text, `${label} came back as ${JSON.stringify(written)}`);
  }
  assert.equal(t.name.length > 0, true);
});

test("a file ACC creates gets the conventional shape", async () => {
  const { formatJsonAs, jsonStyleOf } = await import("@agents-can-communicate/adapter-sdk");

  // No file, no style to preserve. Two spaces and a trailing newline is what
  // everything else in this repository writes.
  assert.equal(formatJsonAs({ a: 1 }, jsonStyleOf(null)), '{\n  "a": 1\n}\n');
});
