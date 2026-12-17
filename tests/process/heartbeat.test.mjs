import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile }
  from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { needsRefresh } from "@agents-can-communicate/hook-runner";
import { processFixtureEnv } from "../helpers/process-env.mjs";
import { removeFixture } from "../helpers/fixture-cleanup.mjs";
import { sourceHook } from "../helpers/source-hook.mjs";

const run = promisify(execFile);
const repo = path.resolve(import.meta.dirname, "..", "..");
const acc = path.join(repo, "bin", "acc.mjs");

/**
 * A session that is working, and looks dead to everyone.
 *
 * One of the four clients fires a heartbeat event. The comment beside the
 * cadence said the others "refresh on every turn instead", and they did not: a
 * session's `heartbeatAt` was written when it attached and never again. Three
 * minutes later - a cadence of 60 seconds, stale at three of them - it went
 * stale and stayed stale however hard it was working.
 *
 * Every roster showed every peer as stale, so the word stopped meaning
 * anything and presence-derived attention became unreliable.
 */
async function workspace(t) {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "acc-beat-")));
  t.after(() => removeFixture(base));
  const project = path.join(base, "project");
  await mkdir(project, { recursive: true });
  const env = await processFixtureEnv(base);
  const fire = async (participant, payload) => (await sourceHook(["codex"],
    { session_id: participant, cwd: project, ...payload },
    { env: { ...env, ACC_PARTICIPANT: participant } })).stdout;
  const attach = participant => fire(participant,
    { hook_event_name: "SessionStart", source: "startup" });
  const turn = participant => fire(participant,
    { hook_event_name: "UserPromptSubmit", prompt: "go" });
  const write = participant => fire(participant, { hook_event_name: "PreToolUse",
    tool_name: "apply_patch",
    tool_input: { command: "*** Begin Patch\n*** Update File: x\n@@\n-a\n+b\n*** End Patch" } });
  // A command that writes nothing, so the write guard has no target to check.
  const shell = participant => fire(participant, { hook_event_name: "PreToolUse",
    tool_name: "shell", tool_input: { command: "git status" } });
  const cli = (...argv) => run(process.execPath, [acc, ...argv, "--cwd", project, "--json"],
    { env });
  const presence = async participant => JSON.parse((await cli("status")).stdout).data
    .participants.find(item => item.participantId === participant)?.presence;

  /** Every session record, aged as if nothing had been heard for this long. */
  const goQuiet = async minutes => {
    const stamp = new Date(Date.now() - minutes * 60_000).toISOString();
    const root = path.join(base, "data", "acc", "workspaces");
    for (const workspaceId of await readdir(root)) {
      for (const area of ["state", "ephemeral"]) {
        const dir = path.join(root, workspaceId, area, "session");
        for (const name of await readdir(dir).catch(() => [])) {
          const file = path.join(dir, name);
          const held = JSON.parse(await readFile(file, "utf8"));
          const record = held.record ?? held;
          record.heartbeatAt = stamp;
          await writeFile(file, `${JSON.stringify(held, null, 2)}\n`);
        }
      }
    }
  };
  // Heard from an hour ahead: however long the hooks that follow take to start, the
  // last sign of life is not old enough to need another.
  const justHeard = () => goQuiet(-60);
  /** The stored session record, byte for byte. */
  const sessionRecord = async () => {
    const root = path.join(base, "data", "acc", "workspaces");
    const [workspaceId] = await readdir(root);
    const dir = path.join(root, workspaceId, "ephemeral", "session");
    return readFile(path.join(dir, (await readdir(dir))[0]), "utf8");
  };
  return { project, env, attach, turn, write, shell, cli, presence, goQuiet, justHeard,
    sessionRecord };
}

test("a turn is a sign of life", async t => {
  const place = await workspace(t);
  await place.attach("worker");
  await place.goQuiet(4);
  assert.equal(await place.presence("worker"), "stale");

  await place.turn("worker");

  assert.equal(await place.presence("worker"), "online",
    "a session that just took a turn still looked dead to its peers");
});

test("a long turn is a sign of life too", async t => {
  const place = await workspace(t);
  await place.attach("worker");
  await place.turn("worker");
  await place.goQuiet(4);

  // Half an hour of tool calls is one turn. A session working that hard should
  // not go stale in the middle of it.
  await place.write("worker");

  assert.equal(await place.presence("worker"), "online");
});

test("a long turn of shell commands is a sign of life too", async t => {
  const place = await workspace(t);
  await place.attach("worker");
  await place.turn("worker");
  await place.goQuiet(4);

  // The refresh sat behind the write guard, and a command with nothing to
  // guard left before reaching it. A session working through the shell went
  // stale three minutes into its turn - measured on 0.8.1, mid-turn.
  await place.shell("worker");

  assert.equal(await place.presence("worker"), "online",
    "a session running shell commands looked dead to its peers");
});

test("a shell command is still a read when the session was heard from lately", async t => {
  const place = await workspace(t);
  await place.attach("worker");
  await place.turn("worker");
  await place.justHeard();
  const before = await place.sessionRecord();

  await place.shell("worker");
  await place.shell("worker");

  assert.equal(await place.sessionRecord(), before,
    "a heartbeat was written for a session heard from seconds ago");
});

test("guarding a write is still a read when the session was heard from lately", async t => {
  const place = await workspace(t);
  await place.attach("worker");
  await place.turn("worker");
  await place.justHeard();
  const before = await readdir(path.join(place.project, "..", "data", "acc", "workspaces"))
    .then(([id]) => path.join(place.project, "..", "data", "acc", "workspaces", id))
    .then(async root => (await readFile(path.join(root, "ephemeral", "session",
      (await readdir(path.join(root, "ephemeral", "session")))[0]), "utf8")));

  await place.write("worker");
  await place.write("worker");

  // Written at most twice a cadence, so the common case costs nothing. Two
  // guarded writes moments apart must not each take the writer lock.
  const root = await readdir(path.join(place.project, "..", "data", "acc", "workspaces"))
    .then(([id]) => path.join(place.project, "..", "data", "acc", "workspaces", id));
  const after = await readFile(path.join(root, "ephemeral", "session",
    (await readdir(path.join(root, "ephemeral", "session")))[0]), "utf8");
  assert.equal(after, before, "a heartbeat was written for a session heard from seconds ago");
});

test("a session with no recorded sign of life gets one", async () => {
  const now = Date.now();

  // `heartbeatAt` is required by the schema, so an absent one cannot happen
  // today. The point is that the decision does not rest on how `Date.parse`
  // treats something that is not a timestamp - it used to, and got the right
  // answer by accident.
  assert.equal(needsRefresh(undefined, now), true);
  assert.equal(needsRefresh("not a date", now), true);
  assert.equal(needsRefresh(new Date(now - 5_000).toISOString(), now), false);
  assert.equal(needsRefresh(new Date(now - 120_000).toISOString(), now), true);
});
