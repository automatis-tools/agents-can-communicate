import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import fs, { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { storeSessionBinding } from "@agents-can-communicate/adapter-sdk";
import { createGitProbe } from "@agents-can-communicate/cli/git-probe";
import { discoverWorkspace } from "@agents-can-communicate/cli/workspace-discovery";
import { publishSessionOwner } from "../src/endpoint-store.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

async function fixture(t) {
  const dataHome = await mkdtemp(path.join(tmpdir(), "acc-pi-identity-"));
  t.after(() => removeFixture(dataHome));
  const sessionId = "saved-pi-session-123";
  const workspaceOf = async cwd => (await discoverWorkspace({ cwd, env: process.env, gitProbe: createGitProbe() })).id;
  const workspaceId = await workspaceOf(dataHome);
  const digest = createHash("sha256").update(JSON.stringify([sessionId, workspaceId])).digest("hex");
  const identity = path.join(dataHome, "acc", "pi-session-identities", `${digest}.json`);
  const publish = (name, reason = "startup", cwd = dataHome) => publishSessionOwner({ dataHome, sessionId,
    pid: process.pid, file: `${process.pid}-${randomBytes(16).toString("hex")}_${sessionId}.json`,
    cwd, wakeDir: path.join(dataHome, "wake"), sessionFile: path.join(dataHome, name),
    reason, credential: "c".repeat(64) });
  return { dataHome, identity, publish, sessionId, workspaceId, workspaceOf };
}

test("interrupted publication leaves the official identity available for retry", async t => {
  const { dataHome, identity, publish } = await fixture(t);
  const hardLink = fs.link;
  const link = t.mock.method(fs, "link", async (temporary, destination) => {
    if (destination !== identity) return hardLink(temporary, destination);
    assert.equal(path.dirname(temporary), path.dirname(identity));
    assert.equal(JSON.parse(await readFile(temporary, "utf8")).sessionFile, path.join(dataHome, "saved.jsonl"));
    await assert.rejects(stat(destination), { code: "ENOENT" });
    throw new Error("interrupted before publication");
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(publish("saved.jsonl"), /interrupted before publication/);
    assert.equal(link.mock.callCount(), 2, "the ID is held before the workspace");
  } finally {
    link.mock.restore();
    syncBuiltinESMExports();
  }
  await assert.rejects(stat(identity), { code: "ENOENT" });
  await (await publish("saved.jsonl"))();
  assert.equal(JSON.parse(await readFile(identity, "utf8")).sessionFile, path.join(dataHome, "saved.jsonl"));
});

test("two session files cannot both claim one Pi ID", async t => {
  const { dataHome, identity, publish } = await fixture(t);
  const contenders = ["first.jsonl", "second.jsonl"];
  const results = await Promise.allSettled(contenders.map(name => publish(name, "resume")));
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  const winner = results.findIndex(result => result.status === "fulfilled");
  await results[winner].value();
  const bytes = await readFile(identity, "utf8");
  assert.equal(JSON.parse(bytes).sessionFile, path.join(dataHome, contenders[winner]));
  for (const reason of ["resume", "startup", "new", "fork", "reload"]) {
    await assert.rejects(publish(contenders[1 - winner], reason));
  }
  await (await publish(contenders[winner], "resume"))();
  assert.equal(await readFile(identity, "utf8"), bytes);
});

for (const [kind, leave] of [
  ["participant", async ({ runtimeDir, participantId }) => {
    const file = path.join(runtimeDir, "state", "participant", `${participantId}.json`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, "{}");
  }],
  ["generic MCP binding", ({ runtimeDir, participantId, workspaceId }) => storeSessionBinding({ runtimeDir,
    harnessSessionId: `mcp:${participantId}:${workspaceId}`, accSessionId: "session_old", generation: "generation_old" })],
  ["native binding", ({ runtimeDir, sessionId }) => storeSessionBinding({ runtimeDir,
    harnessSessionId: `native:pi:${sessionId}`, accSessionId: "session_old", generation: "generation_old" })],
]) {
  test(`a ${kind} at the address holds back only an enrollment that has no identity yet`, async t => {
    const { dataHome, identity, publish, sessionId, workspaceId } = await fixture(t);
    const runtimeDir = path.join(dataHome, "acc", "workspaces", workspaceId);
    const leaveOne = () => leave({ runtimeDir, participantId: `pi-${sessionId}`, sessionId, workspaceId });
    await leaveOne();
    await assert.rejects(publish("saved.jsonl", "resume"), /identity is not owned/);
    await assert.rejects(stat(identity), { code: "ENOENT" });

    await rm(runtimeDir, { recursive: true });
    await (await publish("saved.jsonl"))();
    await leaveOne();
    await (await publish("saved.jsonl", "resume"))();
    await assert.rejects(publish("copied.jsonl", "resume"), /identity is not owned/);
  });
}

test("two launches of one saved file can enroll it at the same time", async t => {
  const { dataHome, identity, publish, sessionId, workspaceId } = await fixture(t);
  const inbox = path.join(dataHome, "acc", "workspaces", workspaceId, "state", "participant", `pi-${sessionId}.json`);
  // The other launch enrolls and opens the inbox right after this one found no identity.
  const look = fs.lstat;
  let raced = false;
  const lstat = t.mock.method(fs, "lstat", async (file, ...rest) => {
    if (raced || file !== identity) return look(file, ...rest);
    raced = true;
    await assert.rejects(look(file, ...rest), { code: "ENOENT" });
    await publish("saved.jsonl", "resume");
    await mkdir(path.dirname(inbox), { recursive: true });
    await writeFile(inbox, "{}");
    return look(`${file}.absent`);
  });
  syncBuiltinESMExports();
  try { await (await publish("saved.jsonl", "resume"))(); }
  finally { lstat.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(raced, true);
});

test("each workspace keeps its own identity for one Pi session ID", async t => {
  const { dataHome, publish, sessionId, workspaceOf } = await fixture(t);
  const elsewhere = path.join(dataHome, "other-project");
  await mkdir(elsewhere);
  const runtimeDir = path.join(dataHome, "acc", "workspaces", await workspaceOf(elsewhere));
  const restoreInbox = async () => {
    const file = path.join(runtimeDir, "state", "participant", `pi-${sessionId}.json`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, "{}");
    await storeSessionBinding({ runtimeDir, harnessSessionId: `native:pi:${sessionId}`,
      accSessionId: "session_saved", generation: "generation_saved" });
  };
  await (await publish("saved.jsonl"))();
  await assert.rejects(publish("copied.jsonl", "resume", elsewhere), /identity is not owned/,
    "a copy may not take the address where the original has not been yet");
  // An inbox restored elsewhere, with its binding, is not proof of an enrollment.
  await restoreInbox();
  await assert.rejects(publish("saved.jsonl", "resume", elsewhere), /identity is not owned/);

  await rm(runtimeDir, { recursive: true });
  await (await publish("saved.jsonl", "resume", elsewhere))();
  await restoreInbox();
  await (await publish("saved.jsonl", "resume", elsewhere))();
  await assert.rejects(publish("copied.jsonl", "resume", elsewhere), /identity is not owned/);
  await (await publish("saved.jsonl", "resume"))();
});

test("an invalid official identity stays reserved for explicit recovery", async t => {
  const { identity, publish } = await fixture(t);
  // Establish the real platform permissions before emulating an old empty record.
  await (await publish("saved.jsonl"))();
  await writeFile(identity, "");
  for (const reason of ["resume", "startup", "new", "fork", "reload"]) {
    await assert.rejects(publish("copy.jsonl", reason));
  }
  assert.equal(await readFile(identity, "utf8"), "");
});
