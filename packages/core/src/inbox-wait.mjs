import { AccError, EXIT } from "@agents-can-communicate/protocol";

import { assertWait, createEventWait } from "./event-wait.mjs";

// A bounded wait on the inbox (#147): it watches the event log and runs one
// ordinary inbox read when the wait ends.
export function createInboxWait(ports, sessions, inbox) {
  const { clock } = ports, { headCursor, untilEvent } = createEventWait(ports);

  async function waitForInbox(input) {
    assertWait(input.waitMs);
    const session = (await sessions.locateSession(input.sessionId, input.workspaceId))?.record;
    if (session == null || session.state !== "open" || session.generation !== input.generation) {
      throw new AccError(EXIT.CONFLICT, "cannot wait on the inbox from this session generation",
        { sessionId: input.sessionId });
    }
    // The wait starts once its starting point is read. A message recorded while
    // that read runs may fall below it, so it counts as already pending; taking
    // the time first would miss a message recorded after the wait had started.
    const cursor = await headCursor(session.workspaceId);
    const started = Date.parse(clock.now());
    const { arrived } = await untilEvent({ workspaceId: session.workspaceId, cursor, deadline: started + input.waitMs,
      wanted: event => event.type === "message.recorded"
        && event.payload?.recipientParticipantIds?.includes(session.participantId) });
    const page = await inbox.listInbox({ sessionId: input.sessionId, generation: input.generation,
      workspaceId: input.workspaceId, limit: input.limit });
    return { ...page, wait: { arrived, waitedMs: Date.parse(clock.now()) - started } };
  }

  return { waitForInbox };
}
