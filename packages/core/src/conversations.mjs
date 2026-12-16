import { createHash } from "node:crypto";
import { AccError, EXIT, SCHEMA_VERSION, validateRecord }
  from "@agents-can-communicate/protocol";

import { projectReleasedClaim, reconstructFinishRetry } from "./finish-retries.mjs";
import { ensureMaterialised } from "./materialisation.mjs";
import { nextTurnDelivery as selectNextTurnDelivery } from "./next-turn-delivery.mjs";
import { assertExactTransaction } from "./ports.mjs";
import { findMessageRetry } from "./message-retry.mjs";
import { prepareDecisionChange } from "./decision-changes.mjs";
import { assertOwnerToken } from "./session-ownership.mjs";

export const receiptId = (messageId, participantId) => `receipt_${createHash("sha256")
  .update(JSON.stringify([messageId, participantId])).digest("base64url")}`;

function assertCurrentSession(tx, session, action, ownerToken) {
  const current = tx.get("session", session.sessionId);
  if (current === null || current.state !== "open"
    || current.generation !== session.generation) {
    throw new AccError(EXIT.CONFLICT, `cannot ${action} from this session generation`,
      { sessionId: session.sessionId });
  }
  assertOwnerToken(current, ownerToken);
}

/**
 * Turn what the sender typed into participant ids that exist.
 *
 * An exact participant id is always taken as written. A name that matches no
 * participant is tried as a client name - `codex`, `claude_code` - because that
 * is what an agent knows about its peers: the roster it is handed names the
 * client, and asking it to first look up `codex-fbqX8o` is a lookup it
 * routinely skips. Every shipped example taught this form while nothing
 * implemented it, so an agent following its own skill was refused on its first
 * attempt to reach anyone.
 *
 * One live session of that client resolves. Two refuse and name them, the way
 * `--session` already refuses to choose between two sessions of one client:
 * guessing is how a question is answered by a session that never had the
 * context. The sender's own client is excluded, or the one client an agent is
 * certain is running becomes the easiest thing to address by accident.
 */
function resolveAddressees(tx, requested, session) {
  const known = new Set(tx.list("participant").map(item => item.participantId));
  return requested.map(name => {
    if (known.has(name)) return name;
    const peers = [...new Set(tx.list("session", item => item.state === "open"
      && item.harness === name && item.participantId !== session.participantId)
      .map(item => item.participantId))].sort();
    if (peers.length === 1) return peers[0];
    if (peers.length > 1) {
      throw new AccError(EXIT.USAGE,
        `could not tell which of ${peers.length} ${name} sessions you meant: `
        + `${peers.join(", ")}. Name one of them, which \`acc status --json\` lists.`,
        { client: name, candidates: peers });
    }
    return name;
  });
}

function addressedRecipients(tx, message, session) {
  if (message.toParticipantIds.length === 0) {
    return [...new Set(tx.list("session", item => item.state === "open"
      && item.participantId !== session.participantId)
      .map(item => item.participantId))].sort();
  }
  const unique = [...new Set(message.toParticipantIds)];
  if (unique.length !== message.toParticipantIds.length) {
    throw new AccError(EXIT.USAGE, "a participant may be addressed only once", {});
  }
  const known = new Set(tx.list("participant").map(item => item.participantId));
  const strangers = unique.filter(participantId => !known.has(participantId));
  if (strangers.length > 0) {
    throw new AccError(EXIT.DATA,
      `no participant here is called ${strangers.join(", ")}. `
      + `This workspace has: ${[...known].sort().join(", ") || "nobody else yet"}`,
    { strangers, known: [...known].sort() });
  }
  return unique;
}

async function threadFor(tx, messageId, inReplyTo) {
  if (inReplyTo === null) return messageId;
  const parent = await tx.load("message", inReplyTo);
  if (parent === null) {
    throw new AccError(EXIT.DATA, "the message being replied to does not exist",
      { inReplyTo });
  }
  return parent.threadId;
}

export async function recordMessageInTransaction({ tx, session, input: raw, now, messageId, ids,
  action = "send a message", ownerToken }) {
  assertExactTransaction(tx);
  assertCurrentSession(tx, session, action, ownerToken);
  // Resolved before anything else reads the recipients, so the stored message
  // names real participants and a retry compares against the same content. A
  // record that kept the client name would address nobody when it is read back.
  const input = await prepareDecisionChange(tx, { ...raw,
    toParticipantIds: resolveAddressees(tx, raw.toParticipantIds ?? [], session) }, session);
  const existing = await findMessageRetry(tx, session, input);
  if (existing !== undefined) {
    return { message: existing, recipientParticipantIds: [], created: false };
  }

  const inReplyTo = input.inReplyTo ?? null;
  const message = validateRecord("message", {
    schemaVersion: SCHEMA_VERSION,
    messageId,
    threadId: await threadFor(tx, messageId, inReplyTo),
    clientMessageId: input.clientMessageId,
    workspaceId: session.workspaceId,
    fromParticipantId: session.participantId,
    fromSessionId: session.sessionId,
    toParticipantIds: input.toParticipantIds ?? [],
    kind: input.kind,
    obligation: input.obligation,
    subject: input.subject,
    body: input.body,
    inReplyTo,
    artifacts: input.artifacts ?? [],
    handoff: input.handoff ?? null,
    ...(input.decisionChange === undefined ? {} : { decisionChange: input.decisionChange }),
    sentAt: now,
    // Facts an older ACC must be able to read past, such as what a withdrawal withdraws (#145).
    ...(input.extensions === undefined ? {} : { extensions: input.extensions }),
  });
  const recipientParticipantIds = addressedRecipients(tx, message, session);
  await tx.load("message", messageId);
  tx.put("message", messageId, message);
  for (const participantId of recipientParticipantIds) {
    await tx.load("receipt", receiptId(messageId, participantId));
    tx.put("receipt", receiptId(messageId, participantId), validateRecord("receipt", {
      schemaVersion: SCHEMA_VERSION,
      messageId,
      workspaceId: session.workspaceId,
      recipientParticipantId: participantId,
      state: "queued",
      updatedAt: now,
      // Kept so the receipt index can leave out a note once it is read (#306). An
      // extension, since a new receipt field would fail validation in an older ACC.
      extensions: { obligation: message.obligation },
    }));
  }
  tx.append({ schemaVersion: SCHEMA_VERSION, eventId: ids.next("event"),
    workspaceId: session.workspaceId, actorSessionId: session.sessionId,
    type: "message.recorded", occurredAt: now,
    payload: { messageId, threadId: message.threadId, recipientParticipantIds } });
  return { message, recipientParticipantIds, created: true };
}

function handoffBody(goal, handoff) {
  const section = (label, items) => items.length === 0
    ? [] : [`${label}:`, ...items.map(item => `- ${item}`)];
  return [goal, handoff.status,
    ...section("completed", handoff.completed),
    ...section("remaining", handoff.remaining),
    ...section("blockers", handoff.blockers)].join("\n");
}

export function createConversationService(ports, sessions) {
  const { store, clock, ids } = ports;

  async function requireSession(input, action, { open = true } = {}) {
    const located = await sessions.locateSession(input.sessionId, input.workspaceId);
    if (located === null || located.record.generation !== input.generation
      || (open && located.record.state !== "open")) {
      throw new AccError(EXIT.CONFLICT, `cannot ${action} from this session generation`,
        { sessionId: input.sessionId });
    }
    assertOwnerToken(located.record, input.ownerToken);
    return located.record;
  }

  async function sendMessage(input) {
    const session = await requireSession(input, "send a message");
    await ensureMaterialised(ports, { workspaceId: session.workspaceId,
      descriptor: input.descriptor, reason: "durable_object", owner: input });
    return store.transaction(async tx => (await recordMessageInTransaction({ tx, session, input,
      now: clock.now(), messageId: ids.next("message"), ids, ownerToken: input.ownerToken })).message,
    { kinds: ["participant", "session", "message", "receipt"], exactKinds: ["message", "receipt"] });
  }

  async function finishSession(input) {
    const located = await sessions.locateSession(input.sessionId, input.workspaceId);
    if (located === null || located.record.generation !== input.generation) {
      throw new AccError(EXIT.CONFLICT, "cannot finish from this session generation",
        { sessionId: input.sessionId });
    }
    const session = located.record;
    assertOwnerToken(session, input.ownerToken);
    await ensureMaterialised(ports, { workspaceId: session.workspaceId,
      descriptor: input.descriptor, reason: "durable_object", owner: input });
    const handoff = {
      status: input.status ?? "partial",
      completed: input.completed ?? [],
      remaining: input.remaining ?? [],
      blockers: input.blockers ?? [],
      verification: input.verification ?? [],
    };
    const messageInput = {
      clientMessageId: input.clientMessageId,
      toParticipantIds: input.toParticipantId === undefined ? [] : [input.toParticipantId],
      kind: "handoff",
      obligation: input.toParticipantId === undefined ? "none" : "acknowledge",
      subject: input.goal,
      body: handoffBody(input.goal, handoff),
      inReplyTo: null,
      artifacts: input.artifacts ?? [],
      handoff,
    };
    const now = clock.now();
    const outcome = await store.transaction(async tx => {
      assertExactTransaction(tx);
      const current = tx.get("session", session.sessionId);
      if (current === null || current.generation !== session.generation) {
        throw new AccError(EXIT.CONFLICT, "cannot finish from this session generation",
          { sessionId: session.sessionId });
      }
      assertOwnerToken(current, input.ownerToken);
      const existing = await findMessageRetry(tx, session, { ...messageInput,
        toParticipantIds: resolveAddressees(tx, messageInput.toParticipantIds, session) });
      if (existing !== undefined) {
        if (existing.fromSessionId !== session.sessionId) {
          throw new AccError(EXIT.CONFLICT,
            "clientMessageId belongs to a different finish generation",
            { clientMessageId: input.clientMessageId, messageId: existing.messageId });
        }
        return { retry: true, message: existing, session: current };
      }
      if (current.state !== "open") {
        throw new AccError(EXIT.CONFLICT, "cannot finish from this session generation",
          { sessionId: session.sessionId });
      }
      const releasedClaims = tx.list("claim",
        claim => claim.ownerSessionId === session.sessionId);
      const recorded = await recordMessageInTransaction({ tx, session, now,
        messageId: ids.next("message"), ids, action: "finish",
        input: messageInput });
      for (const claim of releasedClaims) {
        tx.remove("claim", claim.claimId, tx.generationOf("claim", claim.claimId));
        tx.append({ schemaVersion: SCHEMA_VERSION, eventId: ids.next("event"),
          workspaceId: session.workspaceId, actorSessionId: session.sessionId,
          type: "claim.released", occurredAt: now,
          payload: { claimId: claim.claimId, authority: null, reason: null,
            replacedGeneration: claim.generation } });
      }
      const closed = { ...current, state: "closed", heartbeatAt: now };
      tx.put("session", session.sessionId, closed,
        tx.generationOf("session", session.sessionId));
      tx.append({ schemaVersion: SCHEMA_VERSION, eventId: ids.next("event"),
        workspaceId: session.workspaceId, actorSessionId: session.sessionId,
        type: "session.closed", occurredAt: now,
        payload: { cause: "finish", messageId: recorded.message.messageId,
          sessionGeneration: session.generation,
          releasedClaimIds: releasedClaims.map(claim => claim.claimId) } });
      return { retry: false, message: recorded.message,
        releasedClaims: releasedClaims.map(projectReleasedClaim), session: closed };
    }, { kinds: ["participant", "session", "claim", "message", "receipt"],
      exactKinds: ["message", "receipt"] });
    if (!outcome.retry) {
      return { message: outcome.message, releasedClaims: outcome.releasedClaims,
        session: outcome.session };
    }
    const releasedClaims = await reconstructFinishRetry({ store,
      workspaceId: session.workspaceId, session: outcome.session, message: outcome.message });
    return { message: outcome.message, releasedClaims, session: outcome.session };
  }

  async function pendingMessages(input = {}) {
    return (await nextTurnDelivery(input)).queuedMessages;
  }

  function nextTurnDelivery(input = {}) {
    return selectNextTurnDelivery(store, { ...input, now: clock.now() });
  }

  return { sendMessage, finishSession, pendingMessages, nextTurnDelivery };
}
