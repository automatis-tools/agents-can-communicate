import { EXIT } from "@agents-can-communicate/protocol";

import { assertWait, createEventWait } from "./event-wait.mjs";

/**
 * Claims with an optional bounded wait, `waitMs`: a refused claim is tried again once one that is in its way is
 * released or its lease ends. When the time is up the last refusal stands.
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
      const refused = await acquire(input).then(value => ({ value }), error => ({ error }));
      if (refused.error === undefined) return refused.value;
      const { code, details } = refused.error;
      const blocking = details?.conflicts ?? (details?.claimId === undefined ? [] : [details]);
      if (code !== EXIT.CONFLICT || blocking.length === 0 || Date.parse(clock.now()) >= deadline) throw refused.error;
      const held = new Set(blocking.map(claim => claim.claimId));
      ({ cursor } = await untilEvent({ workspaceId, cursor,
        deadline: Math.min(deadline, ...blocking.map(claim => Date.parse(claim.expiresAt))),
        wanted: event => (event.type === "claim.released" || event.type === "claim.force_released")
          && held.has(event.payload?.claimId) }));
    }
  };

  return { acquireClaim: waiting(claims.acquireClaim), acquireClaims: waiting(claims.acquireClaims) };
}
