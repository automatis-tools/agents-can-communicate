import { AccError, EXIT, SCHEMA_VERSION }
  from "@agents-can-communicate/protocol";

import { ensureMaterialised, isMaterialised } from "./materialisation.mjs";
import { createSessionOpener } from "./session-opening.mjs";
import { assertOwnerToken } from "./session-ownership.mjs";

// A hook-only adapter heartbeats only when its harness gives it a turn, so the
// staleness window is a multiple of the cadence the session itself declared
// rather than one global constant (docs/ARCHITECTURE.md, presence freshness).
const STALE_CADENCE_MULTIPLE = 3;

// The left-message ids one session remembers having been told about (#320).
export const NOTICED_LEFT_LIMIT = 64;

// Two floors, because they answer different questions and neither subsumes the
// other. UNKNOWN_EXPIRY_MS is the "cannot tell" branch: records written before
// pids were recorded, platforms with no process table, an ancestry that did not
// resolve. HARD_EXPIRY_MS exists because pids are recycled - the hazard
// writer-mutex.mjs:72 documents - so a session whose number was reissued to
// something unrelated would otherwise read as alive forever.
const UNKNOWN_EXPIRY_MS = 30 * 60_000;
const HARD_EXPIRY_MS = 24 * 60 * 60_000;

const ageBand = (session, age) =>
  age <= session.heartbeatCadenceMs * STALE_CADENCE_MULTIPLE ? "online" : "stale";

/**
 * @param {{ state: string, heartbeatAt: string, heartbeatCadenceMs: number,
 *   pid?: number | null }} session The record to classify. `pid` absent or
 *   `null` means nobody knows whether the process is alive - never that it is
 *   dead - so age alone judges it.
 * @param {string} now An ISO timestamp, compared against `session.heartbeatAt`.
 * @param {(pid: number) => boolean} pidIsAlive Required, not defaulted: the one
 *   thing that lets `offline` be reached before the age floors do. Called only
 *   when `session.pid` is a real pid, never with `null`.
 * @returns {"online" | "stale" | "offline"}
 * @throws {AccError} EXIT.USAGE when pidIsAlive is not a function.
 */
// A client's end reason is a short word of its own ("clear", "logout").
const END_REASON = /^[a-z][a-z0-9_-]{0,63}$/;

export function classifySessionPresence(session, now, pidIsAlive) {
  // Required rather than defaulted. A probe that defaults to "everyone is
  // alive" turns a forgotten call site into a check that silently passes, which
  // is the failure this repository has already shipped twice.
  if (typeof pidIsAlive !== "function") {
    throw new AccError(EXIT.USAGE, "classifySessionPresence requires a pidIsAlive probe",
      { sessionId: session?.sessionId ?? null });
  }
  if (session.state === "closed") return "offline";
  const age = Date.parse(now) - Date.parse(session.heartbeatAt);
  if (age > HARD_EXPIRY_MS) return "offline";
  const pid = session.pid ?? null;
  // A pid that answers outranks the unknown floor: a live but idle session is
  // exactly what kimi looks like between turns.
  if (pid !== null) return pidIsAlive(pid) ? ageBand(session, age) : "offline";
  return age > UNKNOWN_EXPIRY_MS ? "offline" : ageBand(session, age);
}

/** When the presence rule calls a session offline if no heartbeat renews it
 * and any process it records stays alive; null for a closed session or an
 * unreadable heartbeat. A session that records no process ends at the
 * unknown floor, one that records a process at the hard floor. */
export function presenceExpiresAt(session) {
  if (session?.state === "closed") return null;
  const heartbeat = Date.parse(session?.heartbeatAt);
  if (!Number.isFinite(heartbeat)) return null;
  const floor = (session.pid ?? null) === null ? UNKNOWN_EXPIRY_MS : HARD_EXPIRY_MS;
  return new Date(heartbeat + floor).toISOString();
}

export function createSessionService(ports) {
  const { store, clock, ids, pidIsAlive } = ports;

  async function locate(sessionId, workspaceId) {
    const ephemeral = await store.ephemeral.get("session", sessionId);
    const resolved = workspaceId ?? store.workspaceId ?? ephemeral?.workspaceId;
    if (resolved === undefined) return null;
    const durable = await store.stateRecord(resolved, "session", sessionId);
    if (durable !== null) return { record: durable, durable: true };
    return ephemeral !== null && ephemeral.workspaceId === resolved
      ? { record: ephemeral, durable: false } : null;
  }

  function assertGeneration(existing, generation, action, workspaceId) {
    if (workspaceId !== undefined && existing.record.workspaceId !== workspaceId) {
      throw new AccError(EXIT.CONFLICT, "session is not open in this workspace",
        { sessionId: existing.record.sessionId, workspaceId });
    }
    if (existing.record.generation !== generation) {
      throw new AccError(EXIT.CONFLICT, `cannot ${action} a replaced session generation`,
        { sessionId: existing.record.sessionId, expected: generation,
          actual: existing.record.generation });
    }
  }

  async function heartbeatSession({ sessionId, workspaceId, generation, ownerToken }) {
    const beat = current => {
      if (current === null) return null;
      assertGeneration({ record: current }, generation, "heartbeat", workspaceId ?? store.workspaceId);
      assertOwnerToken(current, ownerToken);
      if (current.state !== "open") {
        throw new AccError(EXIT.CONFLICT, "session is not open", { sessionId });
      }
      return { ...current, heartbeatAt: clock.now() };
    };
    // Heartbeats never append to the semantic event feed: only open, close, and
    // presence transitions surface through cursor sync. Read and validate under
    // the writer lock, so a pending heartbeat cannot restore an old generation.
    // Promoted copies may await cleanup; their durable record already owns writes.
    // The update below writes only a lone session's ephemeral record. A session
    // with none, or in a materialised workspace, is durable - and stays so: a
    // workspace never returns to ephemeral - so it goes straight to the durable
    // record rather than taking the writer lock to find nothing.
    const seen = await store.ephemeral.get("session", sessionId);
    const ephemeral = seen === null || await isMaterialised(store, seen.workspaceId) ? null
      : await store.ephemeral.update("session", sessionId, async current =>
        current !== null && !await isMaterialised(store, current.workspaceId) ? beat(current) : null);
    if (ephemeral !== null) return ephemeral;
    // One session is read, not every session the workspace ever had: a turn's
    // heartbeat took about a second in a workspace with 2,234 of them.
    return store.transaction(async tx => {
      await tx.load("session", sessionId);
      const beaten = beat(tx.get("session", sessionId));
      if (beaten === null) throw new AccError(EXIT.CONFLICT, "session is not open", { sessionId });
      tx.put("session", sessionId, beaten, tx.generationOf("session", sessionId));
      return beaten;
    }, { kinds: ["session"], exactKinds: ["session"] });
  }

  /**
   * Remember the left messages a session's context has carried, so attention
   * tells it about each one once (#320). The ids live in the record's
   * extensions, which an older ACC carries through unchanged; the newest
   * NOTICED_LEFT_LIMIT are kept. Same writer path as a heartbeat.
   */
  async function recordNotices({ sessionId, workspaceId, generation, messageIds }) {
    if (!Array.isArray(messageIds) || messageIds.some(id => typeof id !== "string" || id === "")) {
      throw new AccError(EXIT.USAGE, "recordNotices requires message ids", { sessionId });
    }
    const note = current => {
      if (current === null) return null;
      assertGeneration({ record: current }, generation, "record notices", workspaceId ?? store.workspaceId);
      if (current.state !== "open") {
        throw new AccError(EXIT.CONFLICT, "session is not open", { sessionId });
      }
      const prior = current.extensions?.noticedLeftMessages ?? [];
      const noticedLeftMessages = [...prior.filter(id => !messageIds.includes(id)), ...messageIds]
        .slice(-NOTICED_LEFT_LIMIT);
      return { ...current, extensions: { ...(current.extensions ?? {}), noticedLeftMessages } };
    };
    const seen = await store.ephemeral.get("session", sessionId);
    const ephemeral = seen === null || await isMaterialised(store, seen.workspaceId) ? null
      : await store.ephemeral.update("session", sessionId, async current =>
        current !== null && !await isMaterialised(store, current.workspaceId) ? note(current) : null);
    if (ephemeral !== null) return ephemeral;
    return store.transaction(async tx => {
      await tx.load("session", sessionId);
      const noted = note(tx.get("session", sessionId));
      if (noted === null) throw new AccError(EXIT.CONFLICT, "session is not open", { sessionId });
      tx.put("session", sessionId, noted, tx.generationOf("session", sessionId));
      return noted;
    }, { kinds: ["session"], exactKinds: ["session"] });
  }

  /**
   * Continue the exact session named by a harness binding.
   *
   * Some clients emit SessionStart again after compacting their model context.
   * The binding is already the continuation token: it names both the session
   * and its generation. Refreshing that record preserves one identity without
   * pretending an unrelated or closed generation is still ours.
   *
   * Returns null when the binding can no longer be resumed, so the hook may
   * open a genuinely new session. No semantic event is appended: compaction is
   * not a second agent arriving.
   */
  async function resumeSession({ sessionId, workspaceId, generation, ownerToken,
    adoptClosedOwner = false, ...metadata }) {
    const resolvedWorkspace = workspaceId ?? store.workspaceId;
    const resume = current => {
      if (current === null || current.generation !== generation
        || resolvedWorkspace !== undefined && current.workspaceId !== resolvedWorkspace) return null;
      if (current.state !== "open") {
        // Backfill an older closed record for its existing launch's finish retry.
        if (!adoptClosedOwner || ownerToken === undefined || current.extensions?.ownerToken !== undefined) return null;
        return { ...current, extensions: { ...current.extensions, ownerToken } };
      }
      return { ...current,
      ...(ownerToken === undefined ? {} : { extensions: { ...current.extensions, ownerToken } }),
      pid: metadata.pid ?? null,
      checkoutRoot: metadata.checkoutRoot ?? current.checkoutRoot,
      branch: metadata.branch ?? current.branch,
      enforcement: metadata.enforcement ?? current.enforcement,
      lifecycle: metadata.lifecycle ?? current.lifecycle,
      heartbeatCadenceMs: metadata.heartbeatCadenceMs ?? current.heartbeatCadenceMs,
      heartbeatAt: clock.now(),
      };
    };

    // The compare and replacement happen under the ephemeral store's writer
    // lock. A close or a replacement generation can win before this update or
    // after it, but can never be overwritten from a record read beforehand.
    const ephemeral = await store.ephemeral.update("session", sessionId, async current =>
      current !== null && !await isMaterialised(store, current.workspaceId) ? resume(current) : null);
    if (ephemeral !== null) return ephemeral;

    // Re-read and validate inside the durable transaction for the same reason.
    // Using generationOf only as the put token is insufficient: it protects
    // the envelope write, not the semantic generation carried by the record.
    if (resolvedWorkspace === undefined) return null;
    return store.transaction(async tx => {
      const current = tx.get("session", sessionId);
      const resumed = resume(current);
      if (resumed === null) return null;
      tx.put("session", sessionId, resumed, tx.generationOf("session", sessionId));
      return resumed;
    }, { kinds: ["session"] });
  }

  async function closeSession({ sessionId, workspaceId, generation, endReason = null }) {
    // The client's own word for why, kept in extensions: an older ACC reading
    // the same store skips them, and the session.closed event is unchanged.
    const reason = typeof endReason === "string" && END_REASON.test(endReason) ? endReason : null;
    const close = current => {
      assertGeneration({ record: current }, generation, "close", workspaceId ?? store.workspaceId);
      return { ...current, state: "closed", heartbeatAt: clock.now(),
        ...(reason === null ? {} : { extensions: { ...(current.extensions ?? {}), endReason: reason } }) };
    };
    let ephemeral = null;
    await store.ephemeral.delete("session", sessionId, async current => {
      if (await isMaterialised(store, current.workspaceId)) return false;
      ephemeral = close(current);
      return true;
    });
    if (ephemeral !== null) {
      // Cleanup is a separate locked write; a successor may have appeared since
      // the close. Its intent must survive the old session's delayed cleanup.
      await store.ephemeral.delete("intent", sessionId,
        async () => await store.ephemeral.get("session", sessionId) === null);
      return ephemeral;
    }
    return store.transaction(tx => {
      const current = tx.get("session", sessionId);
      if (current === null) throw new AccError(EXIT.CONFLICT, "session is not open", { sessionId });
      const closed = close(current);
      tx.put("session", sessionId, closed, tx.generationOf("session", sessionId));
      tx.append({ schemaVersion: SCHEMA_VERSION, eventId: ids.next("event"),
        workspaceId: closed.workspaceId, actorSessionId: sessionId, type: "session.closed",
        occurredAt: closed.heartbeatAt, payload: {} });
      return closed;
    }, { kinds: ["session"] });
  }

  /** The participant's most recent session, open or closed, or null. */
  async function lastSessionOf({ participantId, workspaceId }) {
    const resolved = workspaceId ?? store.workspaceId;
    const snapshot = resolved === undefined ? null
      : await store.snapshot(resolved, { kinds: ["workspace", "session"] });
    const records = snapshot?.workspace === null
      ? await store.ephemeral.list("session")
      : snapshot?.sessions ?? await store.ephemeral.list("session");
    const [last] = records.filter(session => session.participantId === participantId)
      .sort((left, right) => Date.parse(right.heartbeatAt) - Date.parse(left.heartbeatAt)
        || right.sessionId.localeCompare(left.sessionId));
    return last === undefined ? null : { sessionId: last.sessionId, generation: last.generation,
      state: last.state, endReason: last.extensions?.endReason ?? null };
  }

  async function listLiveSessions({ participantId, workspaceId, now = clock.now() }) {
    const resolved = workspaceId ?? store.workspaceId;
    const snapshot = resolved === undefined ? null
      : await store.snapshot(resolved, { kinds: ["workspace", "session"] });
    const records = snapshot?.workspace === null
      ? await store.ephemeral.list("session")
      : snapshot?.sessions ?? await store.ephemeral.list("session");
    return records
      .filter(session => session.participantId === participantId
        && classifySessionPresence(session, now, pidIsAlive) !== "offline")
      .sort((left, right) => left.sessionId.localeCompare(right.sessionId))
      .map(session => ({ sessionId: session.sessionId, generation: session.generation }));
  }

  return {
    openSession: createSessionOpener(ports, locate),
    resumeSession,
    heartbeatSession,
    recordNotices,
    closeSession,
    lastSessionOf,
    listLiveSessions,
    locateSession: locate,
    ensureMaterialised: options => ensureMaterialised(ports, options),
  };
}
