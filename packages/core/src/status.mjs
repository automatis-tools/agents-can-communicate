import { classifySessionPresence } from "./sessions.mjs";
import { computeAttention } from "./attention.mjs";
import { isCurrentIntent } from "./intents.mjs";
import { decisionView, isCurrentDecision } from "./decision-state.mjs";
import { awaitsNextTurn } from "./receipts.mjs";

/**
 * Protection level, reported from what is actually enforceable.
 *
 * A guarded claim only protects anything if every live session can be stopped
 * from writing through it. One MCP client with no hooks, or one harness whose
 * model edits through the shell, and the claim is advice - so the workspace is
 * advisory however the claims were written. Reporting "guarded" there would
 * promise enforcement that demonstrably is not present.
 */
function protectionOf(claims, live) {
  if (claims.length === 0) return "none";
  const enforceable = live.every(item => item.session.enforcement === "guarded");
  if (!enforceable) return "advisory";
  return claims.every(claim => claim.enforcement === "guarded") ? "guarded" : "advisory";
}

/**
 * The two things the write guard has to know, and nothing else.
 *
 * `collectStatus` answers a person's question and reads the whole store to do
 * it. The guard asks a much smaller one - who holds a live claim, and what is
 * that owner called - in front of *every file an agent writes*. Reading
 * everything there made the cost grow with the number of messages the workspace
 * had ever carried: measured at about 1.4ms per stored record, so a workspace
 * with a few thousand crosses the hook's five-second budget, after which it
 * fails open and the write goes through unguarded.
 *
 * Sessions and claims are bounded by what is live. Messages, receipts, tasks and
 * events are not bounded by anything, and none of them decides whether a write
 * is allowed.
 */
export function createGuardStateService(ports) {
  const { store, clock } = ports;

  return async function guardState(input = {}) {
    const workspaceId = input.workspaceId ?? store.workspaceId;
    const now = clock.now();
    const snapshot = await store.snapshot(workspaceId, { kinds: ["workspace", "session", "claim"] });
    const sessions = snapshot.workspace !== null
      ? snapshot.sessions
      : await store.ephemeral.list("session");

    return {
      claims: snapshot.claims
        .filter(claim => Date.parse(claim.expiresAt) > Date.parse(now)),
      participants: sessions.map(session => ({
        sessionId: session.sessionId,
        participantId: session.participantId,
        // So the guard can tell whether this session has looked alive recently
        // without a second read. Bounded like the rest of what it asks for.
        heartbeatAt: session.heartbeatAt,
      })),
    };
  };
}

/**
 * The sessions whose client may still be working, and where each was opened.
 *
 * `acc finish` closes a session in the middle of its client's last turn, so a
 * closed record is returned too, marked, while its client answers the presence
 * rule. Only the caller can know whether that client's conversation has ended.
 */
export function createPresentSessionsService({ store, clock, pidIsAlive }) {
  return async function presentSessions(input = {}) {
    const workspaceId = input.workspaceId ?? store.workspaceId;
    const now = clock.now();
    const snapshot = await store.snapshot(workspaceId, { kinds: ["workspace", "session"] });
    const sessions = snapshot.workspace !== null ? snapshot.sessions : await store.ephemeral.list("session");
    return sessions
      .filter(session => classifySessionPresence({ ...session, state: "open" }, now, pidIsAlive) !== "offline")
      .map(session => ({ sessionId: session.sessionId, checkoutRoot: session.checkoutRoot ?? null,
        closed: session.state === "closed" }));
  };
}

export function createStatusService(ports, sessions, deliveryBindings) {
  const { store, clock, pidIsAlive } = ports;

  async function collectStatus(input = {}) {
    const workspaceId = input.workspaceId ?? store.workspaceId;
    const now = clock.now();
    const snapshot = await store.snapshot(workspaceId);

    // A workspace that has not materialised still has a truthful status: its
    // sessions and intents live in the ephemeral area.
    const durable = snapshot.workspace !== null;
    const sessionRecords = durable
      ? snapshot.sessions
      : await store.ephemeral.list("session");
    const intents = durable ? snapshot.intents : await store.ephemeral.list("intent");
    // Classified once, and reused everywhere below. `classifySessionPresence` now
    // asks `pidIsAlive`, a real `process.kill(pid, 0)` syscall for a session with
    // a recorded pid, so it is no longer pure given `now` - a client can exit
    // between two calls inside the same response, and re-reading the same
    // session later in this function can then disagree with what an earlier
    // reading already said. One reading, taken once, is what keeps `counts.live`,
    // the roster filter, and each listed session's `presence` describing the
    // same instant rather than three independent guesses at it.
    const classified = sessionRecords
      .map(session => ({ session, presence: classifySessionPresence(session, now, pidIsAlive) }));
    const live = classified.filter(item => item.presence !== "offline");
    const present = new Set(live.map(item => item.session.sessionId));
    const claims = snapshot.claims
      .filter(claim => Date.parse(claim.expiresAt) > Date.parse(now));
    const currentBindings = await deliveryBindings.currentBindings(now);
    // A live binding and its lease are reported apart. The router refreshes a
    // lapsed lease only through the adapter's own re-verification, and which
    // adapters have one is not a fact core may know, so the reader decides.
    const liveBound = new Map(currentBindings
      .filter(({ binding }) => binding.availableModes.includes("livePush"))
      .map(({ binding, reachable }) => [binding.sessionId, reachable]));
    // What each recipient has not fetched yet, and how far it got. Offered is
    // not read: a transport took the bytes. Queued sits beside it so "0
    // offered" cannot be mistaken for "nothing waits". Replaced decisions
    // leave these counts exactly as they leave the inbox.
    const current = new Set(snapshot.messages.map(decisionView(snapshot.messages))
      .filter(isCurrentDecision).map(message => message.messageId));
    const unretrieved = new Map();
    const tally = key => unretrieved.get(key) ?? { queued: 0, offered: 0 };
    // Narrower than unretrieved: what the recipient's next turn would still
    // show. An offer the next turn already made is unretrieved, but nothing
    // will ever reach the recipient for it again.
    const waiting = new Map();
    for (const receipt of snapshot.receipts) {
      if (!current.has(receipt.messageId)
        || !["queued", "offered"].includes(receipt.state)) continue;
      for (const key of [receipt.recipientParticipantId, null]) {
        const counts = tally(key);
        unretrieved.set(key, { ...counts, [receipt.state]: counts[receipt.state] + 1 });
      }
      if (awaitsNextTurn(receipt)) {
        waiting.set(receipt.recipientParticipantId,
          (waiting.get(receipt.recipientParticipantId) ?? 0) + 1);
      }
    }

    // A participant with no live session but messages waiting for it stays in
    // the roster, by its latest session, so a sender can see where they went.
    const liveParticipants = new Set(live.map(item => item.session.participantId));
    const latest = new Map();
    for (const { session } of classified) {
      const seen = latest.get(session.participantId);
      if (seen === undefined || Date.parse(session.heartbeatAt) > Date.parse(seen.heartbeatAt)) {
        latest.set(session.participantId, session);
      }
    }
    const awaited = new Set([...latest.values()].filter(session => !liveParticipants.has(session.participantId)
      && (waiting.get(session.participantId) ?? 0) > 0)
      .map(session => session.sessionId));

    return {
      workspaceId,
      materialised: durable,
      protection: protectionOf(claims, live),
      // Who is here, unless the caller asks for everyone who ever was. A closed
      // session is never removed - a message is attributed to its sender, and
      // the roster is where "which worktree was that agent in" is answered - so
      // after a month of work this listed sixty entries for one live session.
      // `acc status --all` is how the worktree-cleanup question is asked.
      participants: classified
        .filter(item => input.all === true || item.presence !== "offline"
          || awaited.has(item.session.sessionId))
        .map(({ session, presence }) => ({
        sessionId: session.sessionId,
        participantId: session.participantId,
        harness: session.harness,
        parentSessionId: session.parentSessionId,
        checkoutRoot: session.checkoutRoot ?? null,
        branch: session.branch ?? null,
        enforcement: session.enforcement ?? "advisory",
        lifecycle: session.lifecycle ?? "manual",
        presence,
        // What a stale presence means depends on these. With the process known,
        // stale is idle, since a dead process is offline; with a live binding,
        // a push can wake it. Only a session nobody can observe is not answering.
        processTracked: (session.pid ?? null) !== null,
        liveDelivery: liveBound.has(session.sessionId),
        liveLeaseCurrent: liveBound.get(session.sessionId) === true,
        // A finished intent reads as no intent at all. `--clear` exists so a
        // peer stops seeing work that has stopped, and reporting the summary of
        // a done record made the command and this line contradict each other.
        intent: intents.find(intent => intent.sessionId === session.sessionId
          && isCurrentIntent(intent))?.summary ?? null,
        unretrieved: tally(session.participantId),
        // The client's reason when it ended the session, such as Claude Code's
        // "clear". Kept in the record's extensions, so it is null for 0.7.x.
        // And how many messages its next turn would still show, the count that
        // keeps it listed.
        ...(presence === "offline" ? { endReason: session.extensions?.endReason ?? null,
          waiting: waiting.get(session.participantId) ?? 0 } : {}),
      })),
      // The owner is named twice on purpose. Every command that reaches a peer
      // takes a participant id, so a claim that gave only a session id sent the
      // reader back through the roster to answer "who is holding this, and how
      // do I ask them for it". The session id stays because it is what
      // `acc release --authority` acts on, and because two sessions of one
      // participant are still two holders.
      claims: claims.map(claim => ({
        claimId: claim.claimId,
        resource: claim.resource,
        mode: claim.mode,
        enforcement: claim.enforcement,
        ownerSessionId: claim.ownerSessionId,
        // Read from every session on record, not only the live ones: a claim
        // outliving its session is exactly when this question gets asked.
        ownerParticipantId: sessionRecords
          .find(session => session.sessionId === claim.ownerSessionId)?.participantId ?? null,
        expiresAt: claim.expiresAt,
      })),
      // An offline session's binding is no live channel: the router offers that
      // session nothing. Its own row still says it had one, beside `waiting`.
      deliveryBindings: currentBindings.filter(({ binding }) => present.has(binding.sessionId))
        .map(({ binding, reachable }) => ({
          adapterId: binding.adapterId,
          clientVersion: binding.clientVersion,
          availableModes: [...binding.availableModes],
          livePolicy: binding.livePolicy,
          reachable,
          leaseUntil: binding.leaseUntil,
        })),
      attention: computeAttention(snapshot, { session: null,
        participantId: input.participantId, now, pidIsAlive }),
      counts: {
        live: live.length,
        stale: live.filter(item => item.presence === "stale").length,
        claims: claims.length,
        messages: snapshot.messages.length,
        unretrieved: tally(null),
      },
    };
  }

  return { collectStatus, locateSession: sessions.locateSession };
}
