import { AccError, EXIT } from "@agents-can-communicate/protocol";

import { computeAttention } from "./attention.mjs";
import { classifySessionPresence } from "./sessions.mjs";
import { assertOwnerToken } from "./session-ownership.mjs";
import { assertMessageId, messagePage } from "./message-pages.mjs";
import { decisionView, isCurrentDecision } from "./decision-state.mjs";
import { offerFacts, publicReceipt } from "./receipts.mjs";

const DEFAULT_LIMIT = 100;
const CURSOR = /^[0-9]{16}$/;
const SCOPES = Object.freeze(["delta", "full", "history"]);

function assertScope(scope) {
  if (scope != null && !SCOPES.includes(scope)) {
    throw new AccError(EXIT.USAGE,
      `scope is one of ${SCOPES.join(", ")}; leave it out for ${SCOPES[0]}`, { scope });
  }
}

function assertCursor(cursor) {
  if (typeof cursor !== "string" || !CURSOR.test(cursor)) {
    throw new AccError(EXIT.USAGE,
      "a cursor is the 16-digit sequence a previous sync returned; "
      + "leave it out to start from the beginning", { cursor });
  }
}

export function createSyncService(ports, sessions) {
  const { store, clock, pidIsAlive } = ports;

  async function history(input) {
    const exact = input.messageId !== undefined;
    if (input.current !== undefined && (typeof input.current !== "boolean"
      || input.kind !== "decision" || exact)) {
      throw new AccError(EXIT.USAGE, "current requires a decision history list, without message id");
    }
    if (exact && (input.cursor != null || input.limit !== undefined || input.kind !== undefined)) {
      throw new AccError(EXIT.USAGE, "an exact history read cannot use cursor, limit, or type");
    }
    if (exact) assertMessageId(input.messageId);
    const snapshot = await store.snapshot(input.workspaceId ?? store.workspaceId,
      { kinds: exact ? ["message", "receipt"] : ["message"] });
    const messages = snapshot.messages.map(decisionView(snapshot.messages));
    if (!exact) return messagePage(messages, input,
      { include: message => input.current !== true || isCurrentDecision(message),
        metadata: { scope: "history", view: "summary" } });
    const message = messages.find(item => item.messageId === input.messageId);
    if (message === undefined) {
      throw new AccError(EXIT.DATA, "message is not in this workspace's history");
    }
    // Beside the message rather than inside it: the router offers `items[0]`
    // to a transport, and a sender asking "did they get it" wants every
    // recipient's answer. `sync --scope full` already shows all of it.
    const receipts = snapshot.receipts
      .filter(receipt => receipt.messageId === message.messageId)
      .sort((left, right) => left.recipientParticipantId.localeCompare(right.recipientParticipantId))
      .map(receipt => ({ recipientParticipantId: receipt.recipientParticipantId,
        state: receipt.state, updatedAt: receipt.updatedAt, offer: offerFacts(receipt) }));
    return { scope: "history", view: "message", items: [message], receipts, nextCursor: null };
  }

  async function sync(input = {}) {
    assertScope(input.scope);
    if (input.scope === "history") {
      if (input.ownerToken !== undefined) {
        const located = await sessions.locateSession(input.sessionId, input.workspaceId);
        assertOwnerToken(located?.record, input.ownerToken);
      }
      return history(input);
    }
    if (input.messageId !== undefined || input.kind !== undefined || input.current !== undefined) {
      throw new AccError(EXIT.USAGE, "message, type and current require history scope");
    }
    if (input.cursor != null) assertCursor(input.cursor);
    const workspaceId = input.workspaceId ?? store.workspaceId;
    const now = clock.now();
    const located = input.sessionId === undefined
      ? null : await sessions.locateSession(input.sessionId, workspaceId);
    const session = located?.record ?? null;
    // A caller that reads the store once for a whole turn hands that read over (#298).
    const durable = input.snapshot ?? await store.snapshot(workspaceId);
    const snapshot = durable.workspace !== null
      ? durable
      : { ...durable,
        sessions: await store.ephemeral.list("session"),
        intents: await store.ephemeral.list("intent") };
    if (input.ownerToken !== undefined) {
      assertOwnerToken(snapshot.sessions.find(item => item.sessionId === input.sessionId), input.ownerToken);
    }
    const page = await store.eventsSince(workspaceId, input.cursor ?? null,
      input.limit ?? DEFAULT_LIMIT);
    const attention = computeAttention(snapshot, { session,
      participantId: session?.participantId ?? input.participantId, now, pidIsAlive });
    const roster = snapshot.sessions.map(item => ({
      sessionId: item.sessionId,
      participantId: item.participantId,
      parentSessionId: item.parentSessionId,
      harness: item.harness,
      branch: item.branch ?? null,
      presence: classifySessionPresence(item, now, pidIsAlive),
    }));
    const peers = roster.filter(item => item.sessionId !== session?.sessionId
      && item.presence !== "offline");
    const solo = peers.length === 0 && attention.length === 0
      && snapshot.claims.length === 0;
    return {
      cursor: page.cursor,
      // Where the log starts, when it no longer starts at the beginning. A
      // caller whose cursor precedes this was served a short page, and saying
      // so is the difference between a trim and a silent gap.
      trimmedThrough: page.trimmedThrough ?? null,
      scope: input.scope === "full" ? "full" : "delta",
      solo,
      attention,
      roster,
      events: page.events,
      ...(input.scope === "full" ? { snapshot: { ...snapshot, receipts: snapshot.receipts.map(publicReceipt) } } : {}),
    };
  }

  return { sync };
}
