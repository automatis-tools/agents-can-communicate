import { AccError, EXIT } from "@agents-can-communicate/protocol";

// A bounded wait on the event log, which is append-only and read without the writer lock. A store
// transaction on every poll would take the lock that hooks share under a five-second budget, thirty times
// a minute.

export const WAIT_MAX_MS = 600_000;
const POLL_MS = 500;
const PAGE = 200;

const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

export function assertWait(waitMs) {
  if (!Number.isInteger(waitMs) || waitMs < 1 || waitMs > WAIT_MAX_MS) {
    throw new AccError(EXIT.USAGE, `the wait must be 1 to ${WAIT_MAX_MS} milliseconds`, { waitMs });
  }
}

export function createEventWait({ store, clock, sleep = pause }) {
  // Where a reader that read everything would stand. A store that cannot say so
  // directly is read to the end, which costs one pass over its log.
  async function headCursor(workspaceId) {
    if (typeof store.eventCursor === "function") return store.eventCursor(workspaceId);
    for (let cursor = null; ;) {
      const page = await store.eventsSince(workspaceId, cursor, PAGE);
      if (page.events.length === 0) return page.cursor;
      cursor = page.cursor;
    }
  }

  // Whether a wanted event was recorded after the cursor, and where reading
  // stopped. Retention may trim what the wait already read; a cursor below the
  // trimmed boundary still reads every event that remains.
  async function readSince(workspaceId, wanted, cursor) {
    for (;;) {
      const page = await store.eventsSince(workspaceId, cursor, PAGE);
      if (page.events.some(wanted)) return { arrived: true, cursor: page.cursor };
      if (page.events.length < PAGE) return { arrived: false, cursor: page.cursor };
      cursor = page.cursor;
    }
  }

  /** Waits until `deadline` for an event that `wanted` accepts after `cursor`; whether it came, and where it read to. */
  async function untilEvent({ workspaceId, wanted, cursor, deadline }) {
    for (let arrived = false; ;) {
      ({ arrived, cursor } = await readSince(workspaceId, wanted, cursor));
      const left = deadline - Date.parse(clock.now());
      if (arrived || left <= 0) return { arrived, cursor };
      await sleep(Math.min(POLL_MS, left));
    }
  }

  return { headCursor, untilEvent };
}
