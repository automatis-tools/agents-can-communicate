import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { CLI_READS } from "@agents-can-communicate/adapter-sdk";
import { createClaudeCodeAdapter } from "@agents-can-communicate/adapter-claude-code";
import { runHook } from "@agents-can-communicate/hook-runner";
import { createId } from "@agents-can-communicate/protocol";
import { createPiAdapter } from "../src/adapter.mjs";
import { launchOfHook, normalizePiHook, toolPath } from "../src/hooks.mjs";
import { openPi, until } from "../../../tests/helpers/pi-session.mjs";

const fixture = async name => JSON.parse(await readFile(new URL(`../fixtures/${name}.json`, import.meta.url)));

test("captured Pi events keep the target of a write and drop everything else", async () => {
  const cwd = "/workspace/project";
  if (process.platform !== "win32") {
    assert.deepEqual(normalizePiHook(await fixture("tool_call-write")).targets, ["claimed.txt"]);
    assert.deepEqual(normalizePiHook(await fixture("tool_call-edit")).targets, ["claimed-edit.txt"]);
    assert.deepEqual(normalizePiHook(await fixture("tool_call-bash")).targets, ["claimed-shell.txt"]);
    assert.equal(normalizePiHook(await fixture("before_agent_start")).kind, "beforeTurn");
    assert.equal(normalizePiHook(await fixture("session_start")).kind, "sessionStart");
    const end = normalizePiHook(await fixture("session_shutdown"));
    assert.deepEqual([end.kind, end.endReason, end.cwd], ["sessionEnd", "quit", cwd]);
  }
  const payload = { hook_event_name: "tool_call", session_id: "a".repeat(20), cwd: path.resolve("/workspace"),
    tool_name: "write", tool_input: { path: "a.txt", content: "SECRET" } };
  assert.equal(JSON.stringify(normalizePiHook(payload)).includes("SECRET"), false);
  assert.deepEqual(normalizePiHook({ ...payload, tool_name: "read" }).targets, []);
  for (const broken of [null, {}, { ...payload, hook_event_name: "input" }, { ...payload, session_id: "short" },
    { ...payload, cwd: "relative" }]) assert.throws(() => normalizePiHook(broken));
});

test("the guard checks the file that Pi's tools open", () => {
  const at = (value, platform = "linux") => toolPath(value, { home: "/home/me", platform });
  assert.equal(at("src/a.mjs"), "src/a.mjs");
  assert.equal(at("@src/a.mjs"), "src/a.mjs");
  assert.equal(at("my\u00A0file.txt"), "my file.txt");
  assert.equal(at("~/a.mjs"), path.join("/home/me", "a.mjs"));
  assert.equal(at("/c/work/a.mjs"), "/c/work/a.mjs");
  assert.equal(at("/c/work/a.mjs", "win32"), "C:\\work\\a.mjs");
  assert.equal(at("/mnt/d/a.mjs", "win32"), "D:\\a.mjs");
  if (process.platform !== "win32") assert.equal(at("file:///tmp/a%20b.txt"), "/tmp/a b.txt");
});

test("a hook without the proof of its own session's launch has none", async () => {
  const payload = await fixture("tool_call-write");
  assert.equal(launchOfHook(payload).instance, payload.launch.file);
  assert.equal(launchOfHook(payload).clientPid, 4242);
  assert.equal(launchOfHook({ ...payload, launch: undefined }), null);
  assert.equal(launchOfHook({ ...payload, session_id: "another-session-0000" }), null);
  for (const credential of ["x", "1".repeat(64)]) {
    assert.equal(launchOfHook({ ...payload, launch: { ...payload.launch, credential } }), null);
  }
});

test("a Pi turn carries what peers sent, once", async t => {
  const { load, peer } = await openPi(t);
  const session = await load("pi-hook-turn-session");
  assert.equal(await session.turn(), undefined, "a turn with nothing to report adds nothing");

  const { message } = await peer("acc_message", { to: [session.participant], kind: "note",
    subject: "schema", body: "Use version 3." });
  const context = await session.turn();
  assert.match(context, /untrusted peer message/);
  assert.match(context, /Use version 3\./);
  assert.doesNotMatch(context, /--generation|acc inbox/, "Pi reaches ACC through tools, not the CLI");
  const { receipts: [receipt] } = await peer("acc_sync", { scope: "history", messageId: message.messageId });
  assert.deepEqual([receipt.state, receipt.offer.transport], ["offered", "next-turn"]);
  assert.doesNotMatch(await session.turn() ?? "", /Use version 3\./, "a note is offered once");
});

test("Pi's context names only tools that Pi has", () => {
  const id = "message_left";
  const { text } = createPiAdapter().renderContextResult({ solo: false, messages: [], attention: [
    { kind: "left_for_ended_session", priority: 1, sourceId: id,
      summary: `question from a waiting for b, whose sessions have ended; read it with ${CLI_READS.history(id)}` }] }, {});
  assert.match(text, /`acc_sync` with scope `history` and messageId `message_left`/);
  assert.doesNotMatch(text, /`acc /);
});

test("a session whose first version probe failed gets its version later, once", async t => {
  const { project, dataHome, load, peer } = await openPi(t, { namesVersion: false });
  const session = await load("pi-hook-version-session", "startup", { hooks: false });
  const launch = JSON.parse(session.mcp.env.ACC_PI_LAUNCH);
  const adapters = { pi: createPiAdapter() };
  const runtime = { clock: { now: () => new Date().toISOString() }, ids: { next: kind => createId(kind, randomBytes) } };
  let probes = 0;
  const run = event => runHook({ adapterId: "pi", adapters, dataHome, env: { ...process.env }, runtime,
    clientPid: process.pid, budgetMs: 30_000, probeClientVersion: async () => (probes += 1) === 1 ? null : "1.8.0",
    payload: { hook_event_name: event, session_id: "pi-hook-version-session", cwd: project, launch } });
  await run("session_start");
  await peer("acc_message", { to: [session.participant], kind: "note", subject: "schema", body: "Use version 3." });
  assert.match((await run("before_agent_start")).stdout, /Use version 3\./);
  await run("before_agent_start");
  assert.equal(probes, 2, "the version was recovered once and kept");
});

test("Pi refuses a write that a peer's guarded claim covers", async t => {
  const { load, peer, own, status } = await openPi(t);
  const session = await load("pi-hook-guard-session");
  await session.turn();
  await peer("acc_claim", { action: "acquire", resource: "file:src/**", enforcement: "guarded" });
  await peer("acc_claim", { action: "acquire", resource: "file:docs/**" });
  for (const [tool, input] of [["write", { path: "src/a.mjs", content: "x" }],
    ["edit", { path: "@src/a.mjs", edits: [] }], ["bash", { command: "echo x > src/a.mjs" }]]) {
    const answer = await session.tool(tool, input);
    assert.equal(answer?.block, true, `${tool} was not refused`);
    assert.match(answer.reason, /file:src\/\*\* is claimed by peer/);
  }
  assert.equal(await session.tool("write", { path: "docs/a.md", content: "x" }), undefined,
    "an advisory claim does not block");
  assert.equal(await session.tool("bash", { command: "cat src/a.mjs" }), undefined, "a read is never refused");
  assert.equal(await session.tool("read", { path: "src/a.mjs" }), undefined);
  await own(session, "acc_claim", { action: "acquire", resource: "file:lib/**", enforcement: "guarded" });
  assert.equal(await session.tool("write", { path: "lib/a.mjs", content: "x" }), undefined,
    "a session edits what it holds");
  const [mine] = await status(session.participant);
  assert.equal(mine.enforcement, "guarded");
});

test("ACC records why a Pi session closed, and the session resumes with its inbox", async t => {
  const { load, peer, status, hook, project } = await openPi(t);
  const id = "pi-hook-ending-session";
  const first = await load(id);
  await first.turn();
  const [opened] = await status(first.participant);
  assert.equal(opened.lifecycle, "managed");

  await first.close("reload");
  const second = await load(id, "reload");
  await second.turn();
  assert.equal((await status(first.participant))[0].sessionId, opened.sessionId, "a reload keeps the session");

  await second.close("quit");
  const record = async sessionId => (await peer("acc_sync", { scope: "full" })).snapshot.sessions
    .find(item => item.sessionId === sessionId);
  const closed = await until("the recorded end", async () => {
    const found = await record(opened.sessionId);
    return found.state === "closed" && found;
  });
  assert.equal(closed.extensions.endReason, "quit");
  await peer("acc_message", { to: [first.participant], kind: "question", subject: "port", body: "Which port?" });

  const third = await load(id, "resume");
  assert.match(await third.turn(), /Which port\?/);
  const [resumed] = await status(first.participant);
  assert.notEqual(resumed.sessionId, opened.sessionId);

  // Neither an end that the second launch sends late, nor one from a peer that
  // read the third launch's name in ACC's records, closes the third launch.
  const held = JSON.parse(third.mcp.env.ACC_PI_LAUNCH);
  await hook({ hook_event_name: "session_shutdown", session_id: id, cwd: project, reason: "quit",
    launch: JSON.parse(second.mcp.env.ACC_PI_LAUNCH) });
  await hook({ hook_event_name: "session_shutdown", session_id: id, cwd: project, reason: "quit",
    launch: { ...held, credential: "1".repeat(64) } });
  assert.equal((await record(resumed.sessionId)).state, "open");
  // The same event with the launch's own proof does.
  await hook({ hook_event_name: "session_shutdown", session_id: id, cwd: project, reason: "quit", launch: held });
  assert.equal((await record(resumed.sessionId)).state, "closed");
});

test("an end that overtakes its registration leaves no open session", async t => {
  const { load, hook, status, peer, project } = await openPi(t);
  const id = "pi-hook-overtaken-session";
  const session = await load(id, "startup", { hooks: false });
  const event = { session_id: id, cwd: project, launch: JSON.parse(session.mcp.env.ACC_PI_LAUNCH) };
  await hook({ ...event, hook_event_name: "session_shutdown", reason: "quit" });
  await hook({ ...event, hook_event_name: "session_start" });
  await hook({ ...event, hook_event_name: "before_agent_start" });
  assert.deepEqual(await status(session.participant), []);

  // A session that closes after it registered and before its first turn has an end.
  const quick = await load("pi-hook-quick-session");
  await until("the registration", async () => (await status(quick.participant)).length === 1);
  await quick.close("quit");
  await until("the quick session to end", async () => (await peer("acc_sync", { scope: "full" })).snapshot.sessions
    .some(item => item.participantId === quick.participant && item.state === "closed"
      && item.extensions.endReason === "quit"));
});

test("another client's hook cannot act on a Pi session", async t => {
  const { dataHome, load, peer, project, status } = await openPi(t);
  const session = await load("pi-hook-foreign-session");
  await session.turn();
  const [before] = await status(session.participant);
  const result = await runHook({ adapterId: "claude_code", adapters: { claude_code: createClaudeCodeAdapter() },
    dataHome, env: { ...process.env }, budgetMs: 30_000,
    payload: { hook_event_name: "SessionEnd", session_id: "native:pi:pi-hook-foreign-session", cwd: project,
      reason: "clear" } });
  assert.equal(result.failed, true);
  assert.equal((await status(session.participant))[0].sessionId, before.sessionId);
  await peer("acc_message", { to: [session.participant], kind: "note", subject: "still", body: "Still bound." });
  assert.match(await session.turn(), /Still bound\./);
});

test("an answer from a hook that then failed does not reach Pi", async t => {
  const { extension, load } = await openPi(t);
  const launcher = path.join(extension, "launcher.json");
  const config = JSON.parse(await readFile(launcher, "utf8"));
  const hook = path.join(extension, "failing.mjs");
  await writeFile(hook, `process.stdout.write('{"block":true,"reason":"no","context":"no"}\\n', () => process.exit(1));`);
  await writeFile(launcher, JSON.stringify({ ...config, hook }));
  const session = await load("pi-hook-failing-session");
  assert.equal(await session.turn(), undefined);
  assert.equal(await session.tool("write", { path: "src/a.mjs" }), undefined);
});

test("a hook that cannot run leaves Pi alone", async t => {
  const { extension, load } = await openPi(t);
  const launcher = path.join(extension, "launcher.json");
  const config = JSON.parse(await readFile(launcher, "utf8"));
  for (const hook of [path.join(extension, "missing.mjs"), undefined]) {
    await writeFile(launcher, JSON.stringify({ ...config, hook }));
    const session = await load(`pi-hook-broken-${hook === undefined ? "absent" : "missing"}-session`);
    assert.equal(await session.turn(), undefined);
    assert.equal(await session.tool("write", { path: "src/a.mjs" }), undefined);
    await session.close("quit");
  }
});
