import assert from "node:assert/strict";
import test from "node:test";

import { EXIT } from "@agents-can-communicate/protocol";

import { createCoordinationService } from "../src/service.mjs";
import { createFakeClock, createFakeIds, createMemoryStore }
  from "../../../tests/helpers/memory-store.mjs";

// `acc claim --wait`: a session that asked its peer for a file and waited in the inbox was not told that the
// peer had released it. This wait ends with the claim. Time is a fake clock that each sleep advances.

const WORKSPACE = "workspace_claim_wait";
const PORT = "port:7319";

async function fixture() {
  const clock = createFakeClock("2026-12-30T04:00:00.000Z"), ids = createFakeIds();
  const store = createMemoryStore({ clock, ids, workspaceId: WORKSPACE });
  let slept = 0, onSleep = async () => {}, transactions = 0;
  const service = createCoordinationService({ clock, ids,
    store: { ...store, transaction: (...args) => { transactions += 1; return store.transaction(...args); } },
    sleep: async milliseconds => { slept += 1; clock.advance(milliseconds); await onSleep(slept); } });
  const open = participantId => service.openSession({ workspaceId: WORKSPACE, participantId,
    displayName: participantId, harness: "test", heartbeatCadenceMs: 60_000 });
  const a = await open("a"), b = await open("b");
  return { service, clock, a, b, during: callback => { onSleep = callback; }, slept: () => slept,
    transactions: () => transactions };
}

const owner = session => ({ sessionId: session.sessionId, generation: session.generation });
const claiming = (session, more = {}) => ({ ...owner(session), resource: PORT, reason: "server", ...more });

test("the wait ends with the claim once the holder releases it", async () => {
  const { service, a, b, during, slept, transactions } = await fixture();
  const held = await service.acquireClaim(claiming(a));
  let before;
  during(async count => {
    if (count === 1) before = transactions();
    // Something else goes on in the workspace.
    if (count === 3) await service.acquireClaim(claiming(a, { resource: "port:1" }));
    if (count === 9) {
      assert.equal(transactions() - before, 1, "no poll takes the writer lock");
      await service.releaseClaim({ ...owner(a), claimId: held.claimId });
    }
  });

  const claim = await service.acquireClaim(claiming(b, { waitMs: 60_000 }));

  assert.equal(claim.ownerSessionId, b.sessionId);
  assert.equal(slept(), 9);
});

test("a free resource is claimed at once, also when it was released before the wait", async () => {
  const { service, a, b, slept } = await fixture();
  const held = await service.acquireClaim(claiming(a));
  await service.releaseClaim({ ...owner(a), claimId: held.claimId });
  assert.equal((await service.acquireClaim(claiming(b, { waitMs: 60_000 }))).ownerSessionId, b.sessionId);
  assert.equal(slept(), 0);
});

test("a lease that ends and a session that finishes free the resource too", async () => {
  for (const how of ["expires", "finishes"]) {
    const { service, a, b, during } = await fixture();
    await service.acquireClaim(claiming(a, { leaseSeconds: how === "expires" ? 5 : 1800 }));
    if (how === "finishes") during(async count => { if (count === 2) await service.finishSession({ ...owner(a),
      goal: "done", status: "complete", summary: "done", clientMessageId: "client_finish" }); });
    const claims = await service.acquireClaims({ ...claiming(b), resource: undefined, resources: [PORT, "port:2"],
      waitMs: 60_000 });
    assert.deepEqual(claims.map(item => item.ownerSessionId), [b.sessionId, b.sessionId], how);
  }
});

test("a holder that shortens its lease is waited for no longer than that", async () => {
  const { service, a, b, during, slept } = await fixture();
  const held = await service.acquireClaim(claiming(a));
  during(async count => {
    if (count === 2) await service.renewClaim({ ...owner(a), claimId: held.claimId, leaseSeconds: 5 });
  });
  assert.equal((await service.acquireClaim(claiming(b, { waitMs: 60_000 }))).ownerSessionId, b.sessionId);
  assert.ok(slept() <= 13, `${slept()} polls`);
});

test("when the time is up the refusal names who has it now", async () => {
  const { service, clock, a, b, during } = await fixture();
  const third = await service.openSession({ workspaceId: WORKSPACE, participantId: "c", displayName: "c",
    harness: "test", heartbeatCadenceMs: 60_000 });
  const held = await service.acquireClaim(claiming(a));
  during(async count => {
    if (count !== 2) return;
    await service.releaseClaim({ ...owner(a), claimId: held.claimId });
    await service.acquireClaim(claiming(third));
  });
  const started = Date.parse(clock.now());

  const refused = await service.acquireClaim(claiming(b, { waitMs: 5_000 })).catch(error => error);

  assert.equal(refused.code, EXIT.CONFLICT);
  assert.equal(refused.details.ownerParticipantId, "c");
  assert.equal(Date.parse(clock.now()) - started, 5_000);
});

test("a wait that is no whole time in bounds is refused before anything is claimed", async () => {
  const { service, b, slept } = await fixture();
  for (const waitMs of [0, 600_001, 1.5, "60"]) {
    await assert.rejects(service.acquireClaim(claiming(b, { waitMs })), error => error.code === EXIT.USAGE);
  }
  assert.equal((await service.collectStatus({})).claims.length, 0);
  assert.equal(slept(), 0);
});
