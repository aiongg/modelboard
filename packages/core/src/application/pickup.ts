import type { Agent, AgentEntry, AgentEntryKind, Timestamp } from '@modelboard/shared';
import type { TranscriptReader } from '../domain/ports.ts';

/** Characters of turns the digest keeps, newest first; the first request comes on top. */
export const PICKUP_TURNS_MAX = 24_000;
const FIRST_REQUEST_MAX = 4_000;
const MESSAGE_MAX = 3_000;
const REPLY_MAX = 6_000;
/** Entries read from the end of the transcript; far more than the budget can hold. */
const RECENT_SCAN = 400;
const SCAN_KINDS: readonly AgentEntryKind[] = [
  'user_message',
  'assistant_text',
  'turn_result',
  'notice',
];

const TAG = 'picked_up_chat';

type UserMessage = Extract<AgentEntry, { kind: 'user_message' }>;

interface Turn {
  readonly messages: UserMessage[];
  reply: string | null;
}

export const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

export const attribute = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

/** Chat text can't close the block: `</picked_up_chat` becomes `<\/picked_up_chat`. */
export const body = (text: string, tag = TAG): string =>
  text.replace(new RegExp(`</(${tag})`, 'gi'), String.raw`<\/$1`);

/**
 * Splits entries into turns the way the chat shows them: a message sent while a turn runs
 * belongs to the next turn; a turn's reply is its last assistant text.
 */
const toTurns = (entries: readonly AgentEntry[]): Turn[] => {
  const turns: Turn[] = [];
  /** The turn still running, which later messages wait behind. */
  let open: Turn | null = null;
  let held: UserMessage[] = [];
  for (const entry of entries) {
    switch (entry.kind) {
      case 'user_message':
        if (open) {
          held.push(entry);
        } else {
          open = { messages: [entry], reply: null };
          turns.push(open);
        }
        break;
      case 'assistant_text':
        if (!open) {
          open = { messages: [], reply: null };
          turns.push(open);
        }
        if (entry.text.trim() !== '') open.reply = entry.text;
        break;
      case 'turn_result':
      case 'notice':
        open = null;
        if (held.length > 0) {
          open = { messages: held, reply: null };
          turns.push(open);
          held = [];
        }
        break;
      default:
        break;
    }
  }
  if (held.length > 0) turns.push({ messages: held, reply: null });
  return turns;
};

const messageText = (message: UserMessage, max: number): string => {
  if (message.handoff) {
    return message.manualHandoff ? '(request for a handoff)' : '(automatic request for a handoff)';
  }
  const notes = [
    ...(message.source === 'user' ? [] : ['(sent by another agent)']),
    ...(message.pickup && !message.pickup.fork
      ? [`(picked up from "${message.pickup.title}")`]
      : []),
    ...(message.attachments.length > 0
      ? [
          `(attached: ${message.attachments
            .map((a) => a.item?.title ?? 'a removed item')
            .join(', ')})`,
        ]
      : []),
  ];
  return [...notes, clip(message.text, max)].filter((part) => part !== '').join('\n');
};

const renderTurn = (turn: Turn): string =>
  [
    ...turn.messages.map((m) => `### User\n\n${messageText(m, MESSAGE_MAX)}`),
    ...(turn.reply === null ? [] : [`### Agent\n\n${clip(turn.reply, REPLY_MAX)}`]),
  ].join('\n\n');

/**
 * The handoff the chat's agent wrote: the reply to a handoff request that is the
 * chat's last message, from a turn that ended without an error or a notice (interrupted, failed,
 * session ended). Null otherwise.
 */
const handoffReply = (entries: readonly AgentEntry[]): string | null => {
  const start = entries.findLastIndex((e) => e.kind === 'user_message');
  const request = entries[start];
  if (request?.kind !== 'user_message' || !request.handoff) return null;
  let reply: string | null = null;
  let ended = false;
  for (const entry of entries.slice(start + 1)) {
    if (entry.kind === 'notice') return null;
    if (entry.kind === 'turn_result') {
      if (entry.isError) return null;
      ended = true;
    }
    if (entry.kind === 'assistant_text' && !ended && entry.text.trim() !== '') reply = entry.text;
  }
  return ended ? reply : null;
};

/** What a pickup's first message carries about the chat it picks up from. */
export interface PickupContext {
  /** The digest the agent receives ahead of the user's text. */
  readonly context: string;
  /**
   * The request that started the chain of chats: this chat's first message, or the one its
   * first message carried when it picked up from another chat. Null when it has none.
   */
  readonly firstRequest: string | null;
}

/**
 * What a new chat receives about the chat it picks up from, built from the transcript
 * without a model call: the first request and the most recent turns (the user's messages and
 * the agent's final reply of each), within `PICKUP_TURNS_MAX`, and how to read more.
 */
export const buildPickupContext = async (
  transcripts: TranscriptReader,
  from: Agent,
): Promise<PickupContext> => {
  const [firstMessages, recent] = await Promise.all([
    transcripts.listFirst(from.id, 1, ['user_message']),
    transcripts.listRecent(from.id, RECENT_SCAN, SCAN_KINDS),
  ]);
  const first = firstMessages[0]?.kind === 'user_message' ? firstMessages[0] : null;
  const truncated = recent.length === RECENT_SCAN;
  let window = recent;
  if (truncated) {
    // The scan starts mid-chat: drop the tail of a turn whose message is out of view.
    const start = recent.findIndex((e) => e.kind === 'user_message');
    window = start === -1 ? [] : recent.slice(start);
  }
  const turns = toTurns(window);
  const handoff = handoffReply(window);

  const kept: { turn: Turn; text: string }[] = [];
  let budget = PICKUP_TURNS_MAX;
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i];
    if (!turn) continue;
    const text = renderTurn(turn);
    if (text.length > budget && kept.length > 0) break;
    // The newest turn always goes in, cut to the budget.
    kept.unshift({ turn, text: clip(text, budget) });
    budget -= Math.min(text.length, budget);
  }
  const carried = first?.pickup?.firstRequest ?? null;
  const firstRequest = carried ?? (first && messageText(first, FIRST_REQUEST_MAX));
  const firstKept =
    first !== null && kept.some(({ turn }) => turn.messages.some((m) => m.id === first.id));
  const leftOut = kept.length < turns.length || truncated;
  const showFirst = firstRequest !== null && (carried !== null || !firstKept);

  const reading = 'This is all you can read of the old chat.';
  const moved =
    `The user moved to this new chat from the chat "${from.title}", which had ` + 'grown large. ';
  const checkTree =
    'Before you change anything, check the working tree (git status, git diff) for work in ' +
    'progress the old chat left. The user may add a message after this block.';
  const attrs = `title="${attribute(from.title)}" agent_id="${from.id}"`;
  const wrap = (parts: string[]): string =>
    [`<${TAG} ${attrs}>`, ...parts.map((p) => body(p)), `</${TAG}>`].join('\n\n');

  if (handoff !== null) {
    const parts = [
      moved + 'Below is the handoff its agent wrote for a new session when asked for one.',
      reading,
      checkTree,
      ...(carried === null
        ? []
        : [
            `## First request\n\nMade in an earlier chat that the old chat picked up from:\n\n${carried}`,
          ]),
      `## Handoff\n\n${clip(handoff, PICKUP_TURNS_MAX)}`,
    ];
    return { context: wrap(parts), firstRequest };
  }

  const intro = [
    moved +
      'Below is a digest of it: ' +
      (first === null && turns.length === 0
        ? 'it has no messages.'
        : "the user's messages and the agent's final reply of each turn, without the steps " +
          `in between${leftOut ? '; turns in the middle are left out' : ''}.`),
    reading,
    checkTree,
  ];
  const sections = [
    ...(showFirst
      ? [
          carried === null
            ? `## First request\n\n${firstRequest}`
            : `## First request\n\nMade in an earlier chat that the old chat picked up from:\n\n${firstRequest}`,
        ]
      : []),
    ...(kept.length > 0
      ? [
          `## ${showFirst || leftOut ? 'Recent turns' : 'Turns'}\n\n` +
            kept.map(({ text }) => text).join('\n\n'),
        ]
      : []),
  ];
  return { context: wrap([...intro, ...sections]), firstRequest };
};

const FORK_TAG = 'forked_chat';

/**
 * What a fork's first message carries: that its conversation is the chat `from` up to just
 * before the owner's message sent `at`, and that files and the repo were not rolled back.
 */
export const buildForkNote = (from: Pick<Agent, 'id' | 'title'>, at: Timestamp): string => {
  const text =
    `This conversation was forked from the chat "${from.title}", before the owner's message ` +
    `of ${at}. Everything after that point in the original chat is not part of this ` +
    'conversation. Files and the repo were not rolled back and may have changed since then; ' +
    'check before relying on earlier state.';
  const attrs = `title="${attribute(from.title)}" agent_id="${from.id}"`;
  return [`<${FORK_TAG} ${attrs}>`, body(text, FORK_TAG), `</${FORK_TAG}>`].join('\n');
};
