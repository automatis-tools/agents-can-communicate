import { EXIT } from "@agents-can-communicate/protocol";

import { assertWait, createEventWait } from "./event-wait.mjs";

const CHANGES_A_HOLD = new Set(["claim.released", "claim.force_released", "claim.renewed"]);

/**
 * Claims with an optional bounded wait, `waitMs`: a refused claim is tried again once one that is in its way is
 * released, renewed or its lease ends, and a last time when the time is up. Then the refusal stands.
 */
export function createClaimWait(ports, sessions, claims) {
  const { clock } = ports, { headCursor, untilEvent } = createEventWait(ports);

  const waiting = acquire => async ({ waitMs, ...input }) => {
    if (waitMs === undefined) return acquire(input);
    assertWait(waitMs);
    const workspaceId = (await sessions.locateSession(input.sessionId, input.workspaceId))?.record.workspaceId;
    // Where the log ends is read before each try: a release that comes after the try is after it.
    let cursor = workspaceId === undefined ? null : await headCursor(workspaceId);
    const deadline = Date.parse(clock.now()) + waitMs;
    for (;;) {
      try { return await acquire(input); } catch (error) {
        const blocking = error?.details?.conflicts ?? (error?.details?.claimId === undefined ? [] : [error.details]);
        if (error?.code !== EXIT.CONFLICT || blocking.length === 0 || Date.parse(clock.now()) >= deadline) throw error;
        const held = new Set(blocking.map(claim => claim.claimId));
        // A renewal can bring the end of a lease nearer.
        ({ cursor } = await untilEvent({ workspaceId, cursor,
          deadline: Math.min(deadline, ...blocking.map(claim => Date.parse(claim.expiresAt))),
          wanted: event => CHANGES_A_HOLD.has(event.type) && held.has(event.payload?.claimId) }));
      }
    }
  };

  return { acquireClaim: waiting(claims.acquireClaim), acquireClaims: waiting(claims.acquireClaims) };
}
