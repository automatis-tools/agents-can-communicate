import assert from "node:assert/strict";
import test from "node:test";

import { EXIT } from "@agents-can-communicate/protocol";

import { inOtherCheckouts } from "../src/claims.mjs";
import { createCoordinationService } from "../src/service.mjs";
import { createFakeClock, createFakeIds, createMemoryStore }
  from "../../../tests/helpers/memory-store.mjs";

// The same repository path in two checkouts is two files. A session that was refused such a claim asked its
// peer for the file and waited minutes for an answer, while nothing it could do there touched the peer's file.

const WORKSPACE = "workspace_checkouts";
const FILE = "file:src/a.mjs";

function fixture() {
  const clock = createFakeClock("2026-12-30T04:00:00.000Z");
  const store = createMemoryStore({ clock, ids: createFakeIds(), workspaceId: WORKSPACE });
  const service = createCoordinationService({ store, clock, ids: createFakeIds() });
  const open = (participantId, checkoutRoot) => service.openSession({ workspaceId: WORKSPACE, participantId,
    displayName: participantId, harness: "test", heartbeatCadenceMs: 30_000, checkoutRoot });
  return { service, open };
}

const claiming = (session, overrides = {}) => ({ sessionId: session.sessionId, generation: session.generation,
  resource: FILE, reason: "editing", ...overrides });
const conflict = error => error.code === EXIT.CONFLICT;

test("a file claimed in another checkout is not refused, and the claim names who has it there", async () => {
  const { service, open } = fixture();
  const a = await open("a", "/work/repo-a"), b = await open("b", "/work/repo-b");
  const held = await service.acquireClaim(claiming(a, { resource: "file:src/**" }));
  assert.equal("elsewhere" in held, false);

  const claim = await service.acquireClaim(claiming(b));

  assert.deepEqual(claim.elsewhere, [{ claimId: held.claimId, resource: "file:src/**",
    ownerSessionId: a.sessionId, ownerParticipantId: "a" }]);
  const { claims } = await service.collectStatus({});
  assert.deepEqual(claims.map(item => item.ownerSessionId).sort(), [a.sessionId, b.sessionId].sort());
  assert.equal(claims.some(item => "elsewhere" in item), false, "it is an answer, not a part of the record");
  const [batch] = await service.acquireClaims({ ...claiming(b), resources: [FILE, "file:b.mjs"] });
  assert.equal(batch.elsewhere.length, 1);
});

test("one checkout, one that is not known, and what is not a file still conflict", async () => {
  for (const [name, mine, theirs, resource] of [
    ["one checkout", "/work/repo", "/work/repo", FILE],
    ["not known here", undefined, "/work/repo", FILE],
    ["not known there", "/work/repo", undefined, FILE],
    ["a port", "/work/repo-a", "/work/repo-b", "port:7319"],
  ]) {
    const { service, open } = fixture();
    const a = await open("a", theirs), b = await open("b", mine);
    await service.acquireClaim(claiming(a, { resource }));
    await assert.rejects(service.acquireClaim(claiming(b, { resource })), conflict, name);
  }
});

test("two spellings of a path are one checkout only on Windows", () => {
  const other = (platform, one, two) => inOtherCheckouts({ checkoutRoot: one }, { checkoutRoot: two }, platform);
  assert.equal(other("linux", "/work/Repo", "/work/repo"), true);
  // A volume can tell the two apart here, and Git gives the name that is on the disk.
  assert.equal(other("darwin", "/work/Repo", "/work/repo"), true);
  assert.equal(other("win32", "C:\\work\\Repo", "c:\\work\\repo"), false);
  assert.equal(other("win32", "C:\\work\\repo", "C:/work/repo"), false);
  assert.equal(other("win32", "C:\\work\\a", "C:\\work\\b"), true);
});

test("a shared claim names who shares the file in another checkout too", async () => {
  const { service, open } = fixture();
  const a = await open("a", "/work/repo-a"), b = await open("b", "/work/repo-b"), c = await open("c", "/work/repo-b");
  for (const session of [a, c]) await service.acquireClaim(claiming(session, { mode: "shared" }));
  const claim = await service.acquireClaim(claiming(b, { mode: "shared" }));
  assert.deepEqual(claim.elsewhere.map(item => item.ownerParticipantId), ["a"]);
});

test("a guarded claim holds in every checkout", async () => {
  for (const [theirs, mine] of [["guarded", "advisory"], ["advisory", "guarded"]]) {
    const { service, open } = fixture();
    const a = await open("a", "/work/repo-a"), b = await open("b", "/work/repo-b");
    await service.acquireClaim(claiming(a, { enforcement: theirs }));
    await assert.rejects(service.acquireClaim(claiming(b, { enforcement: mine })), conflict, `${theirs} ${mine}`);
  }
});

test("a peer's claim in another checkout is no attention item on either side", async () => {
  for (const [root, kinds] of [["/work/repo-b", [[], []]], ["/work/repo-a", [["claim_contended"], ["claim_conflict"]]]]) {
    const { service, open } = fixture();
    const a = await open("a", "/work/repo-a"), b = await open("b", root);
    await service.acquireClaim(claiming(a));
    await service.setIntent({ sessionId: b.sessionId, generation: b.generation, summary: "work", mode: "edit",
      resourceHints: [FILE] });
    const seen = await Promise.all([a, b].map(async session => (await service.sync({ sessionId: session.sessionId,
      workspaceId: WORKSPACE })).attention.map(item => item.kind)));
    assert.deepEqual(seen, kinds, root);
  }
});
