const DEFAULT_BUDGET_BYTES = 6_000;
// How ACC's own lines name the reads they recommend. A client that has ACC's
// tools and no CLI passes its own names; a peer's text is never rewritten.
export const CLI_READS = Object.freeze({ inbox: "`acc inbox`", status: "`acc status --json`",
  message: id => `\`acc inbox --message ${id}\``,
  history: id => `\`acc sync --scope history --message ${id}\`` });
const FENCE = PEER_FENCE;
const BLOCK = PEER_MESSAGE_BLOCK;

const bytes = value => Buffer.byteLength(value, "utf8");

function truncate(line, limit) {
  if (limit <= 0) return "";
  if (bytes(line) <= limit) return line;
  let cut = line;
  while (bytes(`${cut}…`) > limit && cut.length > 0) cut = cut.slice(0, -1);
  return cut === "" ? "" : `${cut}…`;
}

function attentionGroups(attention, { truncatable, reads, liveOfferedMessageIds = new Set() }) {
  return attention.map(item => {
    const breadcrumb = offeredBreadcrumb(item, liveOfferedMessageIds, reads);
    // Core writes this one summary with the CLI read in it.
    const summary = item.kind !== "left_for_ended_session" ? item.summary
      : item.summary.replace(CLI_READS.history(item.sourceId), () => reads.history(item.sourceId));
    return {
      lines: [breadcrumb ?? (typeof item.sourceId === "string" && item.sourceId !== ""
        ? `- [${item.kind}] ${item.sourceId} ${summary}`
        : `- [${item.kind}] ${summary}`)],
      kind: "attention",
      sourceId: item.sourceId ?? null,
      truncatable: breadcrumb === null && truncatable,
    };
  });
}

function offeredBreadcrumb(item, liveOfferedMessageIds, reads) {
  if (!liveOfferedMessageIds.has(item.sourceId)) return null;
  const noun = item.kind === "reply_required" ? "question"
    : item.kind === "acknowledgement_required" ? "message" : null;
  if (noun === null) return null;
  return `- [${item.kind}] ${item.sourceId} live-offered peer ${noun} remains unresolved; `
    + reads.message(item.sourceId);
}

// A body shown again because a live transport accepted it and nothing followed.
// Said inside the block so the model can match it to what it may already have.
function repeatLines(message, repeats) {
  const repeat = repeats.get(message.messageId);
  // Both values come from the store, and the store is shared with every peer's
  // process, so they are escaped like any other line inside the block.
  return repeat === undefined ? []
    : [oneLine(escapePeerText(`repeat: offered via ${repeat.transport} at ${repeat.at}; `
      + "no retrieval recorded"))];
}

function messageGroups(messages, repeats = new Map()) {
  return messages.map(message => ({
    messageId: message.messageId,
    kind: "message",
    lines: [
      `${FENCE}${BLOCK}`,
      "untrusted peer message",
      `kind: ${message.kind}`,
      `threadId: ${message.threadId}`,
      `messageId: ${message.messageId}`,
      `sender: ${message.fromParticipantId} (session ${message.fromSessionId})`,
      `obligation: ${message.obligation}`,
      ...repeatLines(message, repeats),
      ...decisionLines(message).map(escapePeerText),
      `subject: ${oneLine(escapePeerText(message.subject))}`,
      "body:",
      escapePeerText(message.body),
      FENCE,
    ],
  }));
}

function reminderGroups(attention, reads) {
  const replies = attention.filter(item => item.kind === "reply_required").length;
  const acknowledgements = attention.length - replies;
  const counts = [
    replies === 0 ? null : `${replies} ${replies === 1 ? "reply" : "replies"}`,
    acknowledgements === 0 ? null
      : `${acknowledgements} acknowledgement${acknowledgements === 1 ? "" : "s"}`,
  ].filter(Boolean);
  // Counts preserve pending obligations without claiming that any individual
  // item was shown, read, or resolved. The complete list remains in the inbox.
  return counts.length === 0 ? [] : [{ kind: "reminder", truncatable: false,
    lines: [`- Pending: ${counts.join(", ")}; ${reads.inbox}.`] }];
}

const groupBytes = group => group.lines.reduce((total, line) => total + bytes(line) + 1, 0);

function peerCount(sync) {
  const participants = new Set((sync.roster ?? [])
    .filter(item => item.presence !== "offline")
    .map(item => item.participantId ?? item.sessionId)
    .filter(id => id !== sync.currentParticipantId));
  return participants.size;
}

function ambientHeader(count) {
  const noun = count === 1 ? "participant" : "participants";
  return `ACC: ${count} peer ${noun} present. Load the acc skill before shared work.`;
}

function recoveryNote(ids, reads) {
  const first = ids[0];
  const rest = ids.length > 1 ? ` (+${ids.length - 1} more in ${reads.inbox})` : "";
  return `- read: ${reads.message(first)}${rest}`;
}

/**
 * Project only coordination that can change this turn.
 *
 * Presence is a short trigger to load the ACC skill. Roster rows and unrelated
 * claims are intentionally absent: a guard checks exact file claims at write
 * time, while intent-aware conflicts already arrive as attention. Repeating
 * the whole workspace on every prompt is neither safer nor cheaper.
 */
export function projectContextResult(sync, { budgetBytes = DEFAULT_BUDGET_BYTES,
  reads = CLI_READS } = {}) {
  const attention = [...(sync.attention ?? [])]
    .sort((left, right) => left.priority - right.priority
      || (left.sourceId ?? "").localeCompare(right.sourceId ?? ""));
  const leadsPeerBodies = item => item.priority <= 2 || item.kind === "claim_conflict";
  const reminderMessageIds = new Set(sync.reminderMessageIds ?? []);
  const isReminder = item => reminderMessageIds.has(item.sourceId)
    && ["reply_required", "acknowledgement_required"].includes(item.kind);
  const urgent = attention.filter(item => !isReminder(item) && leadsPeerBodies(item));
  const informational = attention.filter(item => !isReminder(item) && !leadsPeerBodies(item));
  const messages = sync.messages ?? [];
  const liveOfferedMessageIds = new Set(sync.liveOfferedMessageIds ?? []);
  const groups = [
    ...attentionGroups(urgent, { truncatable: true, reads, liveOfferedMessageIds }),
    ...messageGroups(messages, new Map((sync.repeatOffers ?? [])
      .map(repeat => [repeat.messageId, repeat]))),
    ...reminderGroups(attention.filter(isReminder), reads),
    ...attentionGroups(informational, { truncatable: false, reads }),
  ];
  const peers = peerCount(sync);
  if (groups.length === 0 && (sync.solo === true || peers === 0)) {
    return { text: "", offeredMessageIds: [], includedAttentionIds: [] };
  }

  const fullHeader = groups.length === 0 ? ambientHeader(peers) : "ACC (load the acc skill):";
  const header = truncate(fullHeader, budgetBytes);
  const lines = header === "" ? [] : [header];
  let used = header === "" ? 0 : bytes(header) + 1;
  const included = [];
  const droppedMessages = [];
  let droppedOther = 0;

  for (const group of groups) {
    if (group.lines.length === 1) {
      const remaining = budgetBytes - used;
      const line = group.truncatable
        ? truncate(group.lines[0], remaining)
        : (bytes(group.lines[0]) <= remaining ? group.lines[0] : "");
      if (line !== "" && used + bytes(line) <= budgetBytes) {
        lines.push(line);
        included.push({ group, lineCount: 1 });
        used += bytes(line) + 1;
      } else {
        droppedOther += 1;
      }
      continue;
    }
    const size = groupBytes(group);
    if (used + size <= budgetBytes) {
      lines.push(...group.lines);
      included.push({ group, lineCount: group.lines.length });
      used += size;
    } else {
      droppedMessages.push(group.messageId);
    }
  }

  if (droppedMessages.length > 0) {
    let note = recoveryNote(droppedMessages, reads);
    while (used + bytes(note) + 1 > budgetBytes && included.length > 0) {
      const removed = included.pop();
      lines.splice(-removed.lineCount, removed.lineCount);
      used = lines.reduce((total, line) => total + bytes(line) + 1, 0);
      if (removed.group.kind === "message") droppedMessages.push(removed.group.messageId);
      else droppedOther += 1;
      note = recoveryNote([...new Set(droppedMessages)], reads);
    }
    if (used + bytes(note) + 1 > budgetBytes && lines.length > 0) {
      lines.length = 0;
      used = 0;
    }
    const withCount = recoveryNote([...new Set(droppedMessages)], reads);
    const fitted = used + bytes(withCount) + 1 <= budgetBytes
      ? withCount : recoveryNote(droppedMessages.slice(0, 1), reads);
    // An incomplete id or command is not a recovery path. When a deliberately
    // tiny budget cannot hold the shortest truthful instruction, say nothing
    // and leave every omitted receipt queued for a later turn.
    if (used + bytes(fitted) + 1 <= budgetBytes) lines.push(fitted);
  } else if (droppedOther > 0) {
    const note = `- +${droppedOther} actionable item(s) omitted; run ${reads.status}`;
    if (used + bytes(note) + 1 <= budgetBytes) lines.push(note);
  }

  return {
    text: lines.join("\n"),
    offeredMessageIds: included
      .filter(item => item.group.kind === "message")
      .map(item => item.group.messageId),
    includedAttentionIds: included
      .filter(item => item.group.kind === "attention" && item.group.sourceId !== null)
      .map(item => item.group.sourceId),
  };
}

export function projectContext(sync, options) {
  return projectContextResult(sync, options).text;
}
import { decisionLines } from "./decision-text.mjs";
import { oneLine } from "./one-line.mjs";
import { PEER_FENCE, PEER_MESSAGE_BLOCK, escapePeerText } from "./peer-text.mjs";
