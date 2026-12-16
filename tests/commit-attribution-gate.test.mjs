// Shared real Git/editor/push fixtures keep these entry-point regressions cohesive.
// Splitting this file would duplicate cross-platform hook setup.
// The attribution gate is exercised through its real entry points: the commit-msg
// hook in a scratch repository, the pre-push hook with a stub npm standing in for
// the suite, and the two CLI modes the Lint job runs.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { removeFixture } from "./helpers/fixture-cleanup.mjs";

const run = promisify(execFile);
const repo = path.resolve(import.meta.dirname, "..");
const script = path.join(repo, "scripts", "check-commit-attribution.mjs");
const hooks = path.join(repo, ".githooks");

const ATTRIBUTED = {
  "a Claude co-author trailer":
    "fix: x\n\nCo-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>\n",
  "the Anthropic address under another name": "fix: x\n\nco-authored-by: Assistant <noreply@anthropic.com>\n",
  "a session trailer": "fix: x\n\nClaude-Session: https://claude.ai/code/session_01ABC\n",
  "a generated-with footer": "docs: x\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n",
};
const CLEAN = {
  "the product name in a subject": "feat: deliver peer messages into Claude Code sessions\n",
  "a human co-author": "fix: x\n\nCo-Authored-By: Mykola Maksymenko <maksymenko.ml@gmail.com>\n",
  "claude.ai without a session link": "docs: sign in at claude.ai before the capture\n",
};
const GIT_VARIABLES = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_PREFIX", "GIT_QUARANTINE_PATH"];

// Scratch repositories ignore the machine's own git configuration, global hooks
// included, so a refusal here can only come from this repository's gate.
function gitEnv(extra = {}) {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid",
    GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid", ...extra };
  for (const name of GIT_VARIABLES) delete env[name];
  // Windows names ignore case: the inherited `Path` would stand beside a `PATH`
  // given here, so the one given here is the only one left.
  if (process.platform === "win32") {
    for (const name of Object.keys(extra)) {
      for (const key of Object.keys(env)) {
        if (key !== name && key.toUpperCase() === name.toUpperCase()) delete env[key];
      }
    }
  }
  return env;
}

// git starts the editor through sh, which reads a backslash as an escape: a
// Windows path reaches it with forward slashes, which Windows accepts as well.
const editorCommand = file => (process.platform === "win32" ? file.replaceAll("\\", "/") : file);

async function attempt(file, args, options) {
  try {
    const { stdout, stderr } = await run(file, args, options);
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

async function scratch(t, extraEnv) {
  const base = await mkdtemp(path.join(tmpdir(), "acc-attribution-"));
  t.after(() => removeFixture(base));
  const env = gitEnv(extraEnv);
  const root = path.join(base, "work");
  const git = args => attempt("git", ["-C", root, ...args], { env });
  await run("git", ["init", "-q", "-b", "main", root], { env });
  await run("git", ["init", "-q", "--bare", path.join(base, "remote.git")], { env });
  await git(["remote", "add", "origin", path.join(base, "remote.git")]);
  await git(["config", "core.hooksPath", hooks]);
  await writeFile(path.join(root, "a.mjs"), "export {};\n");
  await git(["add", "a.mjs"]);
  await git(["commit", "-q", "-m", "chore: start"]);
  let serial = 0;
  const commit = async (message, ...flags) => {
    serial += 1;
    await writeFile(path.join(root, `change-${serial}.txt`), `${serial}\n`);
    await git(["add", "-A"]);
    const file = path.join(base, `message-${serial}`);
    await writeFile(file, message);
    return git(["commit", "-q", ...flags, "-F", file]);
  };
  return { base, root, env, git, commit };
}

for (const [name, message] of Object.entries(ATTRIBUTED)) {
  test(`the commit-msg hook refuses ${name}`, async t => {
    const { git, commit } = await scratch(t);
    const before = (await git(["rev-parse", "HEAD"])).stdout;
    const result = await commit(message);
    assert.notEqual(result.code, 0, "an attributed message was committed");
    assert.match(result.stderr, /Claude attribution/);
    assert.equal((await git(["rev-parse", "HEAD"])).stdout, before);
  });
}

for (const [name, message] of Object.entries(CLEAN)) {
  test(`the commit-msg hook accepts ${name}`, async t => {
    const { commit } = await scratch(t);
    const result = await commit(message);
    assert.equal(result.code, 0, result.stderr);
  });
}

// Without an editor git keeps comment lines and a typed scissors line (whitespace
// cleanup), so neither may hide a trailer from a `git commit -F` message.
test("a scissors line or a comment cannot hide a trailer in a message committed without an editor", async t => {
  const { commit } = await scratch(t);
  const hidden = {
    "below a scissors line": "fix: x\n\n# ------------------------ >8 ------------------------\n"
      + "Claude-Session: https://claude.ai/code/session_x\n",
    "on a comment line": "fix: y\n\n# 🤖 Generated with [Claude Code](https://claude.com/claude-code)\n",
  };
  for (const [where, message] of Object.entries(hidden)) {
    const result = await commit(message);
    assert.notEqual(result.code, 0, `a trailer ${where} was committed`);
  }
});

test("an editor session that keeps comments cannot hide a trailer in one", async t => {
  const { base, root, git } = await scratch(t);
  await git(["config", "commit.cleanup", "verbatim"]);
  await writeFile(path.join(root, "b.txt"), "b\n");
  await git(["add", "b.txt"]);
  const editor = path.join(base, "editor.sh");
  await writeFile(editor, '#!/bin/sh\nprintf "fix: z\\n\\n# Claude-Session: https://claude.ai/code/session_x\\n" > "$1"\n');
  await chmod(editor, 0o755);
  const result = await attempt("git", ["-C", root, "commit", "-q"], { env: gitEnv({ GIT_EDITOR: editorCommand(editor) }) });
  assert.notEqual(result.code, 0, "verbatim cleanup stored a commented trailer");
  // The gate refused it, rather than an editor that never ran.
  assert.match(result.stderr, /Claude attribution/);
});

test("a scissors line typed in the editor, with no diff below it, hides nothing", async t => {
  const { base, root, git } = await scratch(t);
  await writeFile(path.join(root, "c.txt"), "c\n");
  await git(["add", "c.txt"]);
  const editor = path.join(base, "editor.sh");
  await writeFile(editor, "#!/bin/sh\nprintf \"fix: w\\n\\n# ------------------------ >8 ------------------------\\n"
    + 'Claude-Session: https://claude.ai/code/session_x\\n" > "$1"\n');
  await chmod(editor, 0o755);
  const result = await attempt("git", ["-C", root, "commit", "-q"], { env: gitEnv({ GIT_EDITOR: editorCommand(editor) }) });
  assert.notEqual(result.code, 0, "a trailer below a typed scissors line was committed");
  assert.match(result.stderr, /Claude attribution/);
});

// git builds its scissors line and recognises comments from core.commentChar.
test("with another comment character, only that character marks comments and scissors", async t => {
  const { base, root, git } = await scratch(t);
  await git(["config", "core.commentChar", ";"]);
  const editorWriting = async (name, text) => {
    const editor = path.join(base, `${name}.sh`);
    await writeFile(editor, `#!/bin/sh\nprintf "${text}" > "$1"\n`);
    await chmod(editor, 0o755);
    await writeFile(path.join(root, `${name}.txt`), `${name}\n`);
    await git(["add", `${name}.txt`]);
    return attempt("git", ["-C", root, "commit", "-q"], { env: gitEnv({ GIT_EDITOR: editorCommand(editor) }) });
  };

  const dropped = await editorWriting("dropped", "fix: c\\n\\n; Claude-Session: https://claude.ai/code/session_x\\n");
  assert.equal(dropped.code, 0, dropped.stderr);
  assert.equal((await git(["log", "-1", "--format=%B"])).stdout.trim(), "fix: c");

  await git(["config", "commit.cleanup", "scissors"]);
  const kept = await editorWriting("kept", "fix: d\\n\\n# ------------------------ >8 ------------------------\\n"
    + "Claude-Session: https://claude.ai/code/session_x\\n");
  assert.notEqual(kept.code, 0, "a `#` scissors line hid a trailer git keeps under `;` comments");
  assert.match(kept.stderr, /Claude attribution/);
});

test("under scissors cleanup an editor session loses everything below the line, so it passes", async t => {
  const { base, root, git } = await scratch(t);
  await git(["config", "commit.cleanup", "scissors"]);
  await writeFile(path.join(root, "d.txt"), "d\n");
  await git(["add", "d.txt"]);
  const editor = path.join(base, "editor.sh");
  await writeFile(editor, "#!/bin/sh\nprintf \"fix: s\\n\\n# ------------------------ >8 ------------------------\\n"
    + 'Claude-Session: https://claude.ai/code/session_x\\n" > "$1"\n');
  await chmod(editor, 0o755);
  const result = await attempt("git", ["-C", root, "commit", "-q"], { env: gitEnv({ GIT_EDITOR: editorCommand(editor) }) });
  assert.equal(result.code, 0, result.stderr);
  assert.equal((await git(["log", "-1", "--format=%B"])).stdout.trim(), "fix: s");
});

// git hands commit-msg the file before its own cleanup, so the hook sees comment
// lines and, under `git commit -v`, the staged diff below the scissors line.
test("a trailer in a comment or in the `git commit -v` diff is not the message", async t => {
  const { base, root, git } = await scratch(t);
  await writeFile(path.join(root, "fixture.txt"), Object.values(ATTRIBUTED).join(""));
  await git(["add", "fixture.txt"]);
  const editor = path.join(base, "editor.sh");
  await writeFile(editor, "#!/bin/sh\n"
    + 'printf "test: keep trailer strings as fixture data\\n\\n# Claude-Session: https://claude.ai/code/session_x\\n"'
    + ' | cat - "$1" > "$1.new"\nmv "$1.new" "$1"\n');
  await chmod(editor, 0o755);
  const result = await attempt("git", ["-C", root, "commit", "-q", "-v"],
    { env: gitEnv({ GIT_EDITOR: editorCommand(editor) }) });
  assert.equal(result.code, 0, result.stderr);
});

// The real pre-push hook, with a stub npm standing in for the eight-minute suite.
async function stubNpmEnv(t, script = "#!/bin/sh\nexit 0\n") {
  const stub = await mkdtemp(path.join(tmpdir(), "acc-attribution-npm-"));
  t.after(() => removeFixture(stub));
  await writeFile(path.join(stub, "npm"), script);
  await chmod(path.join(stub, "npm"), 0o755);
  // Model both query and final execution with a private real npm bin package.
  // The tracked discovery probe still runs; no real project npm can fall through.
  const npmRoot = path.join(stub, "fixture-npm");
  await mkdir(npmRoot);
  const cli = path.join(npmRoot, "npm-cli.js");
  await writeFile(path.join(npmRoot, "package.json"), JSON.stringify({ name: "npm", bin: { npm: "npm-cli.js" } }));
  await writeFile(cli, `if (process.argv[2] === '--version') console.log('1.0.0');
    else {
      const result = require('node:child_process').spawnSync('sh',
        [${JSON.stringify(editorCommand(path.join(stub, "npm")))}, ...process.argv.slice(2)], {stdio:'inherit'});
      process.exitCode = result.status ?? 1;
    }`);
  // Synchronize named ESM imports because push-targets imports spawn directly.
  const preload = path.join(stub, "npm-recorder.cjs");
  await writeFile(preload, `const childProcess = require('node:child_process');
    const spawn = childProcess.spawn;
    childProcess.spawn = function(file, args, options) {
      if (args?.[0] === '/d' && args?.[4] === 'npm --version --offline --update-notifier=false --logs-max=0 --color=false') {
        return spawn(process.execPath, [${JSON.stringify(cli)}, '--version', '--offline', '--update-notifier=false', '--logs-max=0', '--color=false'], options);
      }
      return spawn(file, args, options);
    };
    require('node:module').syncBuiltinESMExports();`);
  // Windows has no /usr/bin: git, and the sh and xargs the hook runs, are where
  // the machine's own PATH finds them, behind the stub.
  const system = process.platform === "win32"
    ? (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter) : ["/usr/bin", "/bin"];
  return { PATH: [stub, path.dirname(process.execPath), ...system].join(path.delimiter),
    ComSpec: process.env.ComSpec ?? (process.platform === "win32" ? process.env.COMSPEC : "/bin/sh"),
    NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require=${JSON.stringify(editorCommand(preload))}`].filter(Boolean).join(" ") };
}

// Exercise both fixed discovery and final Node/npm-cli on every host.
// The private recorder must never run real project npm tests or packs.
test("the npm recorder handles discovery and Node/npm-cli without changing semantic argv", async t => {
  const { root, env } = await scratch(t, await stubNpmEnv(t, `#!/bin/sh\nprintf '<%s>\\n' "$@"\n`));
  const command = pathToFileURL(path.join(repo, "scripts/push-targets.mjs")).href;
  const args = ["test", "--", "--selection-plan", "owned path & (literal) %x% !y! ^.json", "--if-needed"];
  const result = await attempt(process.execPath, ["--input-type=module", "-e",
    `import {runPushCommand} from ${JSON.stringify(command)};
     await runPushCommand("npm", ${JSON.stringify(args)}, {cwd:process.cwd(),platform:"win32"});`], { cwd: root, env });
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(result.stdout, args.map(arg => `<${arg}>\n`).join(""));
});

test("the pre-push hook refuses attributed commits before the suite runs", async t => {
  const { git, commit } = await scratch(t, await stubNpmEnv(t));

  assert.equal((await git(["push", "-q", "origin", "main"])).code, 0, "a clean first push was refused");
  assert.equal((await commit(ATTRIBUTED["a session trailer"], "--no-verify")).code, 0);
  assert.equal((await commit("chore: clean on top\n")).code, 0);
  const refused = await git(["push", "-q", "origin", "main"]);
  assert.notEqual(refused.code, 0, "a push carrying an attributed commit went through");
  assert.match(refused.stderr, /fix: x/);
  const published = (await git(["ls-remote", "origin", "refs/heads/main"])).stdout.split("\t")[0];
  assert.equal(published, (await git(["rev-parse", "HEAD~2"])).stdout.trim());

  const branch = await git(["push", "-q", "origin", "HEAD:refs/heads/feature"]);
  assert.notEqual(branch.code, 0, "a new branch carrying an attributed commit went through");
});

test("a new branch cannot carry an attributed commit that another remote branch already has", async t => {
  const { git, commit } = await scratch(t, await stubNpmEnv(t));
  assert.equal((await git(["push", "-q", "origin", "main"])).code, 0);
  assert.equal((await commit(ATTRIBUTED["a Claude co-author trailer"], "--no-verify")).code, 0);
  // Fixture only: the attributed commit reaches the remote the way it would have
  // before this gate existed.
  assert.equal((await git(["push", "-q", "--no-verify", "origin", "HEAD:refs/heads/legacy"])).code, 0);
  assert.equal((await commit("chore: clean work on top\n")).code, 0);
  const pushed = await git(["push", "-q", "origin", "HEAD:refs/heads/new-feature"]);
  assert.notEqual(pushed.code, 0, "a new branch carried attributed history already on origin/legacy");
  // Deleting the attributed branch pushes nothing and must stay possible.
  const deleted = await git(["push", "-q", "origin", ":refs/heads/legacy"]);
  assert.equal(deleted.code, 0, deleted.stderr);
});

// The hook syntax-checks every tracked module before the suite; the check runs
// in a pool, and a module that does not parse still stops the push by name.
test("the pre-push hook refuses a tracked module that does not parse", async t => {
  const { root, git } = await scratch(t, await stubNpmEnv(t));
  await writeFile(path.join(root, "broken.mjs"), "export const = 1;\n");
  await git(["add", "broken.mjs"]);
  assert.equal((await git(["commit", "-q", "-m", "chore: a module that does not parse"])).code, 0);
  const refused = await git(["push", "-q", "origin", "main"]);
  assert.notEqual(refused.code, 0, "a push carrying a module that does not parse went through");
  assert.match(refused.stderr, /broken\.mjs/);
});

// A throwaway measurement branch carries a probe for a CI runner, nothing that
// is merged or packed: its push runs the attribution and lint gates, not the
// suite. The stub npm fails, so a push that ran the suite would be refused.
test("a push of measurement branches alone skips the suite, and nothing else does", async t => {
  const { git, commit } = await scratch(t,
    await stubNpmEnv(t, "#!/bin/sh\necho 'suite ran' >&2\nexit 1\n"));

  const probe = await git(["push", "-q", "origin", "HEAD:refs/heads/measure/probe"]);
  assert.equal(probe.code, 0, probe.stderr);
  assert.doesNotMatch(probe.stderr, /suite ran/);
  const feature = await git(["push", "-q", "origin", "HEAD:refs/heads/feature"]);
  assert.notEqual(feature.code, 0, "a feature branch was pushed without the suite");
  assert.match(feature.stderr, /suite ran/);
  const both = await git(["push", "-q", "origin", "HEAD:refs/heads/measure/two", "HEAD:refs/heads/other"]);
  assert.notEqual(both.code, 0, "a push naming another branch skipped the suite");

  assert.equal((await commit(ATTRIBUTED["a session trailer"], "--no-verify")).code, 0);
  const attributed = await git(["push", "-q", "origin", "HEAD:refs/heads/measure/attributed"]);
  assert.notEqual(attributed.code, 0, "a measurement branch carried an attributed commit");
});

test("the Lint mode refuses attributed history and accepts a clean one", async t => {
  const { root, env, commit } = await scratch(t);
  const clean = await attempt(process.execPath, [script, "--history", "HEAD"], { cwd: root, env });
  assert.equal(clean.code, 0, clean.stderr);
  assert.equal((await commit(ATTRIBUTED["a generated-with footer"], "--no-verify")).code, 0);
  const dirty = await attempt(process.execPath, [script, "--history", "HEAD"], { cwd: root, env });
  assert.equal(dirty.code, 1);
  assert.match(dirty.stderr, /docs: x/);
});

// git allows every control character but NUL in a message, so the history reader
// must not split records on one of them.
test("a control character in a clean message cannot break the history reader", async t => {
  const { root, env, commit } = await scratch(t);
  assert.equal((await commit("chore: odd\x01bytes\x02here\n\nbody\x01line\n")).code, 0);
  const clean = await attempt(process.execPath, [script, "--history", "HEAD"], { cwd: root, env });
  assert.equal(clean.code, 0, clean.stderr);
  assert.equal((await commit(`fix: x\x01y\n\nClaude-Session: https://claude.ai/code/session_z\n`, "--no-verify")).code, 0);
  const dirty = await attempt(process.execPath, [script, "--history", "HEAD"], { cwd: root, env });
  assert.equal(dirty.code, 1, dirty.stderr);
  assert.match(dirty.stderr, /Claude-Session/);
});

test("the Lint mode checks a pull request description handed over in the environment", async t => {
  const check = body => attempt(process.execPath, [script, "--text-env", "PR_BODY"],
    { env: { ...process.env, PR_BODY: body } });
  for (const message of Object.values(ATTRIBUTED)) assert.equal((await check(message)).code, 1, message);
  for (const message of Object.values(CLEAN)) assert.equal((await check(message)).code, 0, message);
  assert.equal((await check("")).code, 0, "an empty description is clean");
});

test("an unknown mode is a usage error, not a pass", async () => {
  const result = await attempt(process.execPath, [script, "--everything"], {});
  assert.equal(result.code, 2);
});

test("deletion-only pushes do not parse the working tree or run the suite", async t => {
  const { root, git } = await scratch(t,
    await stubNpmEnv(t, "#!/bin/sh\necho 'suite ran' >&2\nexit 1\n"));
  assert.equal((await git(["push", "-q", "origin", "HEAD:refs/heads/measure/delete"])).code, 0);
  await writeFile(path.join(root, "a.mjs"), "export const = ;\n");
  const deleted = await git(["push", "-q", "origin", ":refs/heads/measure/delete"]);
  assert.equal(deleted.code, 0, deleted.stderr);
  assert.doesNotMatch(deleted.stderr, /suite ran|SyntaxError/);
});

test("only a clean HEAD tree can request full-suite receipt reuse", async t => {
  const stub = "#!/bin/sh\nif [ \"$2\" = -- ]; then echo 'receipt requested' >&2; "
    + "else echo 'suite required' >&2; fi\nexit 0\n";
  const { root, git, commit } = await scratch(t, await stubNpmEnv(t, stub));
  // A known full-suite runner contract permits --if-needed. Older or arbitrary
  // npm scripts receive plain npm test instead of an unsupported extra option.
  await mkdir(path.join(root, "scripts"));
  for (const file of ["run-tests.mjs", "test-shards.mjs"]) {
    await writeFile(path.join(root, "scripts", file), await readFile(path.join(repo, "scripts", file)));
  }
  await writeFile(path.join(root, "package.json"), JSON.stringify({ scripts: { test: "node scripts/run-tests.mjs" } }));
  assert.equal((await commit("chore: known suite contract\n")).code, 0);
  const clean = await git(["push", "-q", "origin", "HEAD:refs/heads/clean"]);
  assert.equal(clean.code, 0, clean.stderr);
  assert.match(clean.stderr, /receipt requested/);
  await writeFile(path.join(root, "a.mjs"), "export const changed = true;\n");
  const dirty = await git(["push", "-q", "origin", "HEAD:refs/heads/dirty"]);
  assert.equal(dirty.code, 0, dirty.stderr);
  assert.match(dirty.stderr, /suite required/);
  await git(["update-index", "--assume-unchanged", "a.mjs"]);
  const hidden = await git(["push", "-q", "origin", "HEAD:refs/heads/hidden"]);
  assert.equal(hidden.code, 0, hidden.stderr);
  assert.match(hidden.stderr, /suite required/);
  await git(["update-index", "--no-assume-unchanged", "a.mjs"]);
  assert.equal((await commit("chore: another tree\n")).code, 0);
  const other = await git(["push", "-q", "origin", "HEAD~1:refs/heads/other"]);
  assert.equal(other.code, 0, other.stderr);
  assert.match(other.stderr, /suite required/);
});

test("pushed-tree comparison reads actual bytes even when size and mtime match", async t => {
  const { root, env, git } = await scratch(t);
  const treeCheck = path.join(repo, "scripts", "push-tree-check.mjs");
  const check = () => attempt(process.execPath, [treeCheck], { cwd: root, env });
  assert.equal((await check()).code, 0, "a committed working tree could not certify reuse");
  const file = path.join(root, "a.mjs");
  const before = await stat(file);
  await git(["config", "core.trustctime", "false"]);
  await writeFile(file, "throw 12; \n");
  await utimes(file, before.atime, before.mtime);
  assert.equal((await stat(file)).size, before.size);
  assert.equal((await check()).code, 1, "different actual bytes were trusted as the pushed tree");
});
