import { AccError, EXIT, SCHEMA_VERSION, createId, validateRecord }
  from "@agents-can-communicate/protocol";

import { claimResources, releaseSelectors, selectReleaseClaims } from "./claim-selectors.mjs";
import { ensureMaterialised } from "./materialisation.mjs";
import { classifySessionPresence } from "./sessions.mjs";
import { assertOwnerToken } from "./session-ownership.mjs";

const GLOB = "/**";

const split = resource => {
  const index = resource.indexOf(":");
  return { scheme: resource.slice(0, index), rest: resource.slice(index + 1) };
};

/**
 * Two resources overlap when they name the same thing or when one is a glob
 * prefix of the other. Comparison is per path segment, so `file:ab/c` is not
 * inside `file:a/**` - raw string prefixes are how this check usually goes
 * wrong. Adapters may add richer overlap keys; the core rule stays generic.
 */
export function overlaps(left, right) {
  if (left === right) return true;
  const a = split(left);
  const b = split(right);
  if (a.scheme !== b.scheme) return false;
  const covers = (glob, plain) => glob.rest.endsWith(GLOB)
    && (plain.rest === glob.rest.slice(0, -GLOB.length)
      || plain.rest.startsWith(`${glob.rest.slice(0, -GLOB.length)}/`));
  return covers(a, b) || covers(b, a);
}

// Git gives a checkout as the disk spells it, but on Windows a path can come in another case or with other slashes.
const checkoutOf = (session, platform) => platform === "win32"
  ? session?.checkoutRoot?.replaceAll("\\", "/").toLowerCase() : session?.checkoutRoot ?? undefined;

/** Whether two sessions are known to work in different checkouts. */
export function inOtherCheckouts(one, other, platform = process.platform) {
  const first = checkoutOf(one, platform), second = checkoutOf(other, platform);
  return first !== undefined && second !== undefined && first !== second;
}

/**
 * Whether a claim is on the files of its owner's checkout only: the same path in another checkout is another file.
 * A guarded claim was asked to stop every peer's writes, so it holds everywhere.
 */
export const holdsInOneCheckout = claim => claim.resource.startsWith("file:") && claim.enforcement !== "guarded";

export const isElsewhere = (claim, owner, session) => holdsInOneCheckout(claim) && inOtherCheckouts(owner, session);

const isLive = (claim, now) => Date.parse(claim.expiresAt) > Date.parse(now);

export function createClaimService(ports, sessions) {
  const { store, clock, ids, pidIsAlive } = ports;

  async function requireOwner(input, action, tx, allowEphemeral = false) {
    const current = tx === undefined
      ? (await sessions.locateSession(input.sessionId, input.workspaceId))?.record
      : tx.get("session", input.sessionId)
        ?? (allowEphemeral ? await store.ephemeral.get("session", input.sessionId) : null);
    if (current == null || current.state !== "open") {
      throw new AccError(EXIT.CONFLICT, `cannot ${action} from a session that is not open`,
        { sessionId: input.sessionId });
    }
    if (current.generation !== input.generation) {
      throw new AccError(EXIT.CONFLICT, `cannot ${action} with a replaced session generation`,
        { sessionId: input.sessionId });
    }
    assertOwnerToken(current, input.ownerToken);
    return current;
  }

  function conflictWith(existing, owner, now, snapshotSessions) {
    const ownerSession = snapshotSessions.find(item => item.sessionId === existing.ownerSessionId);
    // Staleness is reported so the requester can decide what to do; it never
    // releases the claim on its own.
    const ownerPresence = ownerSession === undefined
      ? "offline"
      : classifySessionPresence(ownerSession, now, pidIsAlive);
    return new AccError(EXIT.CONFLICT, "the resource is already claimed", {
      claimId: existing.claimId,
      resource: existing.resource,
      ownerSessionId: existing.ownerSessionId,
      ownerParticipantId: ownerSession?.participantId ?? null,
      ownerPresence,
      expiresAt: existing.expiresAt,
      requestedBy: owner.sessionId,
    });
  }

  // One sentence a model can act on: who holds it, until when, and what to do
  // next. The details stay for scripts (#146). The text serves the CLI and MCP
  // alike, so it names a command only where the user runs it: a force release.
  function holdText(requested, conflict) {
    // The session as well: a client that shows only this text needs it (as the write guard says it).
    const holder = conflict.ownerParticipantId === null ? `session ${conflict.ownerSessionId}`
      : `${conflict.ownerParticipantId} (session ${conflict.ownerSessionId})`;
    const as = conflict.resource === requested ? "" : ` as ${conflict.resource}`;
    return `${requested} is claimed by ${holder}${as} until ${conflict.expiresAt}`;
  }
  function nextAction(conflict) {
    return conflict.ownerPresence === "offline"
      ? "its session is offline, so ask your user whether to release it with "
        + `acc release --claim ${conflict.claimId} --authority human --reason "<their decision>", `
        + "or retry after it expires"
      : `ask ${conflict.ownerParticipantId ?? "its holder"} to release it, `
        + "claim a narrower resource, or retry after it expires";
  }

  async function acquire(input, resources, batch) {
    const session = await requireOwner(input, "claim");
    resources = claimResources(resources);
    const workspaceId = session.workspaceId;
    await ensureMaterialised(ports, { workspaceId, descriptor: input.descriptor,
      reason: "durable_object", owner: input });
    return store.transaction(async tx => {
      await requireOwner(input, "claim", tx);
      const now = clock.now();
      const expiresAt = new Date(Date.parse(now) + (input.leaseSeconds ?? 1800) * 1000)
        .toISOString();
      const existing = tx.list("claim");
      const live = existing.filter(claim => isLive(claim, now));
      const mode = input.mode ?? "exclusive";
      const enforcement = input.enforcement ?? "advisory";
      const known = tx.list("session"), byId = new Map(known.map(item => [item.sessionId, item]));
      const mySession = byId.get(session.sessionId) ?? session;
      // For each resource the peers' claims on it. One on another checkout's file has its owner here, to be named.
      const overlapping = new Map(resources.map(resource => [resource, live
        .filter(claim => claim.ownerSessionId !== session.sessionId && overlaps(claim.resource, resource))
        .map(claim => {
          const owner = byId.get(claim.ownerSessionId);
          return { claim, elsewhereOwner: enforcement !== "guarded" && isElsewhere(claim, owner, mySession) ? owner : undefined };
        })]));
      const conflicts = resources.flatMap(resource => overlapping.get(resource)
        .filter(({ claim, elsewhereOwner }) => elsewhereOwner === undefined
          && (claim.mode === "exclusive" || mode === "exclusive"))
        .map(({ claim }) => ({ requestedResource: resource, ...conflictWith(claim, session, now, known).details })));
      if (conflicts.length > 0) {
        if (!batch) {
          const { requestedResource, ...details } = conflicts[0];
          throw new AccError(EXIT.CONFLICT,
            `${holdText(requestedResource, details)}; ${nextAction(details)}.`, details);
        }
        const message = "batch claim conflicts:\n" + conflicts.map(conflict =>
          `${holdText(conflict.requestedResource, conflict)}; ${nextAction(conflict)}.`).join("\n");
        throw new AccError(EXIT.CONFLICT, message, { conflicts });
      }
      // Validate every record before staging a write, including renewals.
      const records = resources.map(resource => {
        const mine = existing.find(claim => claim.ownerSessionId === session.sessionId
          && claim.resource === resource);
        const claimId = mine?.claimId ?? createId("claim");
        return { mine, record: validateRecord("claim", {
          schemaVersion: SCHEMA_VERSION,
          claimId,
          workspaceId,
          ownerSessionId: session.sessionId,
          resource,
          mode,
          enforcement,
          reason: input.reason,
          // Reuse a lapsed record, but start a new period of holding it.
          acquiredAt: mine !== undefined && isLive(mine, now) ? mine.acquiredAt : now,
          expiresAt,
          generation: ids.next("generation"),
        }) };
      });
      for (const { mine, record } of records) {
        const { claimId, resource } = record;
        tx.put("claim", claimId, record, tx.generationOf("claim", claimId));
        tx.append({ schemaVersion: SCHEMA_VERSION, eventId: ids.next("event"), workspaceId,
          actorSessionId: session.sessionId, type: mine === undefined ? "claim.acquired"
            : "claim.renewed", occurredAt: now,
          payload: { claimId, resource, mode: record.mode } });
      }
      // Who has the same path in another checkout is told with the claim, and not kept in it.
      return records.map(({ record }) => {
        const peers = overlapping.get(record.resource).filter(item => item.elsewhereOwner !== undefined)
          .map(({ claim, elsewhereOwner }) => ({ claimId: claim.claimId, resource: claim.resource,
            ownerSessionId: claim.ownerSessionId, ownerParticipantId: elsewhereOwner.participantId }));
        return peers.length === 0 ? record : { ...record, elsewhere: peers };
      });
    }, { kinds: ["session", "claim"] });
  }

  async function renewClaim(input) {
    const session = await requireOwner(input, "renew");
    let record = null;
    await store.transaction(async tx => {
      await requireOwner(input, "renew", tx);
      const existing = tx.get("claim", input.claimId);
      if (existing === null || existing.ownerSessionId !== session.sessionId) {
        throw new AccError(EXIT.CONFLICT, "only the owning session generation may renew a claim",
          { claimId: input.claimId });
      }
      // A lapsed claim no longer holds its resource, so another session may
      // have taken it since. Acquire repeats the conflict check and reuses
      // the lapsed record when the resource is still free (#295). The clock
      // is read inside the transaction, where the check and the write agree.
      const now = clock.now();
      if (!isLive(existing, now)) {
        throw new AccError(EXIT.CONFLICT,
          `claim ${input.claimId} has lapsed; acquire the resource again`,
          { claimId: input.claimId, resource: existing.resource, expiresAt: existing.expiresAt });
      }
      const expiresAt = new Date(Date.parse(now) + (input.leaseSeconds ?? 1800) * 1000)
        .toISOString();
      record = { ...existing, expiresAt, generation: ids.next("generation") };
      tx.put("claim", input.claimId, record, tx.generationOf("claim", input.claimId));
      tx.append({ schemaVersion: SCHEMA_VERSION, eventId: ids.next("event"),
        workspaceId: existing.workspaceId, actorSessionId: session.sessionId,
        type: "claim.renewed", occurredAt: now, payload: { claimId: input.claimId } });
    }, { kinds: ["session", "claim"] });
    return record;
  }

  async function removeClaims(input, selectors, { authority = null, reason = null } = {}) {
    const session = await requireOwner(input, "release");
    return store.transaction(async tx => {
      await requireOwner(input, "release", tx, true);
      const now = clock.now();
      const selected = selectReleaseClaims(tx, selectors, session.sessionId);
      for (const existing of selected) {
        const owned = existing.ownerSessionId === session.sessionId;
        if (!owned && authority !== "human" && authority !== "policy") {
          throw new AccError(EXIT.CONFLICT,
            "force release requires human or policy authority",
            { claimId: existing.claimId, authority });
        }
      }
      for (const existing of selected) {
        const owned = existing.ownerSessionId === session.sessionId;
        // Remove the live record; per-resource events retain its history.
        tx.remove("claim", existing.claimId, tx.generationOf("claim", existing.claimId));
        tx.append({ schemaVersion: SCHEMA_VERSION, eventId: ids.next("event"),
          workspaceId: existing.workspaceId, actorSessionId: session.sessionId,
          type: owned ? "claim.released" : "claim.force_released", occurredAt: now,
          payload: { claimId: existing.claimId, authority,
            reason, replacedGeneration: existing.generation } });
      }
      return selected;
    }, { kinds: ["session", "claim"] });
  }

  return {
    acquireClaim: async input => (await acquire(input, [input.resource], false))[0],
    acquireClaims: input => acquire(input, input.resources, true),
    renewClaim,
    releaseClaims: async input => removeClaims(input, releaseSelectors(input)),
    releaseClaim: async input => { await removeClaims(input, { claimIds: [input.claimId] }); },
    forceReleaseClaim: async input => { await removeClaims(input, { claimIds: [input.claimId] },
      { authority: input.authority, reason: input.reason });
    },
  };
}
