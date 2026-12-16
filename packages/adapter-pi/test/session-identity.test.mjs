import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import fs, { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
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
  const digest = createHash("sha256").update(sessionId).digest("hex");
  const identity = path.join(dataHome, "acc", "pi-session-identities", `${digest}.json`);
  const publish = (name, reason = "startup", cwd = dataHome) => publishSessionOwner({ dataHome, sessionId,
    pid: process.pid, file: `${process.pid}-${randomBytes(16).toString("hex")}_${sessionId}.json`,
    cwd, wakeDir: path.join(dataHome, "wake"), sessionFile: path.join(dataHome, name),
    reason, credential: "c".repeat(64) });
  return { dataHome, identity, publish, sessionId };
}

test("interrupted publication leaves the official identity available for retry", async t => {
  const { dataHome, identity, publish } = await fixture(t);
  const link = t.mock.method(fs, "link", async (temporary, destination) => {
    assert.equal(destination, identity);
    assert.equal(path.dirname(temporary), path.dirname(identity));
    assert.equal(JSON.parse(await readFile(temporary, "utf8")).sessionFile, path.join(dataHome, "saved.jsonl"));
    await assert.rejects(stat(destination), { code: "ENOENT" });
    throw new Error("interrupted before publication");
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(publish("saved.jsonl"), /interrupted before publication/);
    assert.equal(link.mock.callCount(), 1);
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

test("first enrollment preserves a Pi binding in another workspace", async t => {
  const { dataHome, identity, publish, sessionId } = await fixture(t);
  const runtimeDir = path.join(dataHome, "acc", "workspaces", "workspace_legacy");
  await storeSessionBinding({ runtimeDir, harnessSessionId: `native:pi:${sessionId}`,
    accSessionId: "session_saved", generation: "generation_saved" });
  await assert.rejects(publish("copied.jsonl", "resume"), /identity is not owned/);
  await assert.rejects(stat(identity), { code: "ENOENT" });
});

test("an ordinary participant and MCP binding elsewhere do not reserve a Pi identity", async t => {
  const { dataHome, identity, publish, sessionId } = await fixture(t);
  const workspace = "workspace_other";
  const runtimeDir = path.join(dataHome, "acc", "workspaces", workspace);
  const participantId = `pi-${sessionId}`;
  const participantDir = path.join(runtimeDir, "state", "participant");
  await mkdir(participantDir, { recursive: true });
  await writeFile(path.join(participantDir, `${participantId}.json`), JSON.stringify({ participantId }));
  await storeSessionBinding({ runtimeDir, harnessSessionId: `mcp:${participantId}:${workspace}`,
    accSessionId: "session_ordinary", generation: "generation_ordinary" });
  await (await publish("saved.jsonl", "resume"))();
  assert.equal(JSON.parse(await readFile(identity, "utf8")).sessionId, sessionId);
});

test("a workspace symlink to a regular file does not block first enrollment", async t => {
  const { dataHome, identity, publish, sessionId } = await fixture(t);
  const workspaces = path.join(dataHome, "acc", "workspaces");
  const target = path.join(dataHome, "regular-file");
  await mkdir(workspaces, { recursive: true });
  await writeFile(target, "not a workspace");
  const workspaceLink = path.join(workspaces, "workspace_bad_link");
  try { await symlink(target, workspaceLink, "file"); }
  catch (error) {
    if (error.code === "EPERM") { t.skip("this account may not create symlinks"); return; }
    throw error;
  }
  // Windows can report ENOENT for this probe. Exercise the POSIX failure
  // mode on either platform if the scan incorrectly descends into the link.
  const read = fs.readFile;
  const probe = t.mock.method(fs, "readFile", async (file, options) => {
    if (String(file).startsWith(`${workspaceLink}${path.sep}`)) {
      throw Object.assign(new Error("not a directory"), { code: "ENOTDIR" });
    }
    return read(file, options);
  });
  syncBuiltinESMExports();
  try { await (await publish("saved.jsonl", "resume"))(); }
  finally { probe.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(JSON.parse(await readFile(identity, "utf8")).sessionId, sessionId);
});

test("a cyclic workspace symlink does not block first enrollment", async t => {
  const { dataHome, identity, publish, sessionId } = await fixture(t);
  const workspaceLink = path.join(dataHome, "acc", "workspaces", "workspace_cycle");
  await mkdir(path.dirname(workspaceLink), { recursive: true });
  try { await symlink(workspaceLink, workspaceLink, "dir"); }
  catch (error) {
    if (error.code === "EPERM") { t.skip("this account may not create symlinks"); return; }
    throw error;
  }
  await (await publish("saved.jsonl", "resume"))();
  assert.equal(JSON.parse(await readFile(identity, "utf8")).sessionId, sessionId);
});

test("a participant at the Pi address holds back only the first enrollment", async t => {
  const { dataHome, identity, publish, sessionId } = await fixture(t);
  const { id } = await discoverWorkspace({ cwd: dataHome, env: process.env, gitProbe: createGitProbe() });
  const participant = path.join(dataHome, "acc", "workspaces", id, "state", "participant", `pi-${sessionId}.json`);
  await mkdir(path.dirname(participant), { recursive: true });
  await writeFile(participant, "{}");
  await assert.rejects(publish("saved.jsonl", "resume"), /identity is not owned/);
  await assert.rejects(stat(identity), { code: "ENOENT" });

  await rm(participant);
  await (await publish("saved.jsonl"))();
  await writeFile(participant, "{}");
  await (await publish("saved.jsonl", "resume"))();
  await assert.rejects(publish("copied.jsonl", "resume"), /identity is not owned/);
});

test("an identity enrolled in one workspace does not open an unbound inbox in another", async t => {
  const { dataHome, publish, sessionId } = await fixture(t);
  const elsewhere = path.join(dataHome, "other-project");
  await mkdir(elsewhere);
  const { id } = await discoverWorkspace({ cwd: elsewhere, env: process.env, gitProbe: createGitProbe() });
  const runtimeDir = path.join(dataHome, "acc", "workspaces", id);
  const participant = path.join(runtimeDir, "state", "participant", `pi-${sessionId}.json`);
  await (await publish("saved.jsonl"))();
  await (await publish("saved.jsonl", "resume", elsewhere))();

  await mkdir(path.dirname(participant), { recursive: true });
  await writeFile(participant, "{}");
  await assert.rejects(publish("saved.jsonl", "resume", elsewhere), /identity is not owned/);
  await (await publish("saved.jsonl", "resume"))();

  await storeSessionBinding({ runtimeDir, harnessSessionId: `native:pi:${sessionId}`,
    accSessionId: "session_saved", generation: "generation_saved" });
  await (await publish("saved.jsonl", "resume", elsewhere))();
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
