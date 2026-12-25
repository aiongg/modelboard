import {
  AgentId,
  MESSAGE_TEXT_MAX,
  neutralised,
  PEER_TOOL_NAMES,
  quotedAgentText,
  RESOURCE_TOOL_NAMES,
  TASK_TOOL_NAMES,
} from '@modelboard/shared';
import type { Ask, HandoffData, Task, Timestamp } from '@modelboard/shared';

/** A task as other tasks' packets name it. */
export interface TaskRef {
  key: string;
  title: string;
  lifecycle: Task['lifecycle'];
  state: string;
  stall: Task['stall'];
}

export interface PacketCard {
  id: string;
  kind: string;
  title: string;
  summary: string;
  pinned: boolean;
  /** A newer card replaces it. */
  superseded: boolean;
}

export interface PacketMessage {
  at: Timestamp;
  from: string;
  text: string;
}

/** One message of the owner's conversation with a task's sessions, as the chat showed it. */
export interface TalkMessage {
  at: Timestamp;
  /** The session that wrote it; null for the owner. */
  author: string | null;
  text: string;
}

export interface TaskPacketInput {
  task: Task;
  key: string;
  brief: string | null;
  /** The brief's card, which holds the full text. */
  briefId: string | null;
  /** The session that wrote the brief; null when the owner did. */
  briefAuthor: string | null;
  parent: TaskRef | null;
  requester: TaskRef | null;
  /** The task's cards other than the brief, oldest first. */
  cards: readonly PacketCard[];
  asks: readonly Ask[];
  children: readonly TaskRef[];
  dependsOn: readonly TaskRef[];
  /** For a new session: what happened since the last one ended. */
  since: {
    answers: readonly Ask[];
    messages: readonly PacketMessage[];
    /** Messages from other agents left out because the previous session took them in. */
    handled: number;
    /** The session before this one, which received those messages. */
    previousSession: string;
  } | null;
  handoff: (HandoffData & { author: string | null; cardId: string }) | null;
  /** Handoffs of the task other than `handoff`. */
  earlierHandoffs: number;
  /** The end of the owner's conversation with the sessions this one continues, oldest first. */
  talk: readonly TalkMessage[];
  /** Said by whoever started the session. */
  note: string | null;
  /** The task's Needs you text; '' when there is none. */
  catchup: string;
}

const PROTOCOL_REMINDER =
  'You work on this task as one of its sessions. Tell the owner in your replies what they ' +
  'should see or decide, and keep the Needs you section current with needs_you. For a ' +
  'decision, give the context and your recommendation, and the owner answers in the chat. Close ' +
  'sub-tasks you created when they are done, with the evidence in the summary; close a top-level task only when ' +
  'the owner asks. Use handoff() when your context runs low. When your reply shows the owner ' +
  'a file to look at (an image, screenshot, mockup, PDF or report), add it with ' +
  'resource_create in the same turn rather than only giving its path. Resources are for the ' +
  'owner: working material goes in files in the ' +
  "project's `.thoughts/` folder. Put long documents the owner should read there and add " +
  'them as a file resource. Write concisely without ' +
  'dropping what matters; the owner reads on a phone: short lines and lists, not tables.';

const TALK_INTRO =
  'Copied from the chat by Modelboard, word for word, oldest first: what the owner typed and ' +
  'the replies they read. For the owner this is one conversation, and it goes on with you. ' +
  'Messages from other agents and the replies to them are left out.';

const CONTINUE_REMINDER =
  'You continue the conversation above. Take up its last subject: if the owner asked for ' +
  'something that is not finished, go on with it, and answer what was not answered. Your first ' +
  'reply follows on from the last one they read. Do not introduce yourself, open with a general ' +
  'status report, or ask again what they have answered. Their instructions and answers above ' +
  'still hold, as if typed to you; check that an approval for a single action was not used already.';

/** The notes every task keeps (Brief, Plan, Open questions), by their first line. */
const STANDING_NOTES = ['brief', 'plan', 'open questions'];

/** A standing note's place among the cards; other cards come after them. */
const standingRank = (card: PacketCard): number => {
  if (card.kind !== 'note') return STANDING_NOTES.length;
  const rank = STANDING_NOTES.indexOf(card.title.trim().replace(/:$/, '').toLowerCase());
  return rank === -1 ? STANDING_NOTES.length : rank;
};

const firstLine = (text: string): string =>
  text.split('\n').find((line) => line.trim() !== '') ?? '';

const refLine = (ref: TaskRef): string => {
  const stall = ref.stall ? `, stalled: ${ref.stall.reason}` : '';
  const state = ref.state.trim() === '' ? '' : ` — ${firstLine(ref.state)}`;
  return `- ${ref.key} ${ref.title} (${ref.lifecycle}${stall})${state}`;
};

/** Text a session wrote, quoted so that it is never taken for the owner's. */
const byAuthor = (id: string, author: string | null, text: string): string =>
  author === null ? text : quotedAgentText(id, author, text);

const handoffPart = (title: string, text: string | undefined): string[] =>
  text === undefined || text.trim() === '' ? [] : [`${title}:`, text, ''];

/** A handoff as a session reads it, whole. */
export const handoffText = (h: HandoffData): string =>
  [
    ...handoffPart('In the middle of', h.inProgress),
    ...handoffPart('What the owner asked for that still holds', h.ownerInstructions),
    ...handoffPart('Decisions', h.decisions),
    h.summary,
    '',
    ...handoffPart('Read first', h.mustRead),
    ...handoffPart('Warnings', h.warnings),
    `Next step: ${h.nextStep}`,
    ...h.openQuestions.map((q) => `- Open question: ${q}`),
  ].join('\n');

const askLine = (ask: Ask): string => {
  const options =
    ask.options.length === 0
      ? ''
      : ` Options: ${ask.options.map((o) => `${o.id}=${o.label}`).join('; ')}.`;
  const head = `- ${ask.id} [${ask.kind}${ask.blocking ? ', blocking' : ''}, to ${ask.audience}] ${firstLine(ask.text)}${options}`;
  if (!ask.answer) return head;
  const chosen = ask.answer.optionId === null ? '' : `${ask.answer.optionId}: `;
  const by =
    ask.answeredBy !== null && AgentId.safeParse(ask.answeredBy).success ? ask.answeredBy : null;
  return `${head}\n  Answer: ${chosen}${byAuthor(`${ask.id}-answer`, by, ask.answer.text)}`;
};

const section = (title: string, lines: readonly string[]): string[] =>
  lines.length === 0 ? [] : ['', `## ${title}`, ...lines];

/**
 * Most a packet holds. A new session's first message is its packet, so it stays under
 * `MESSAGE_TEXT_MAX`, with room for the quote markers and anything a sender adds.
 */
export const PACKET_TEXT_MAX = MESSAGE_TEXT_MAX - 10_000;

/** Each part's own cap; a part also gets no more than what the parts before it left. */
const BRIEF_MAX = 20_000;
const HANDOFF_MAX = 30_000;
/** Above what `readOwnerTalk` returns, with room for each message's markers. */
const TALK_SECTION_MAX = 45_000;
const NOTE_MAX = 4_000;
const BLOCK_MAX = 20_000;
const LINE_MAX = 2_000;
const MESSAGE_MAX = 1_500;
const MESSAGES_MAX = 40_000;
/** Room for a quote's markers and the line that says what was shortened. */
const SLACK = 400;

/** `text`, cut to `max` characters with a note on where the rest is. */
const clip = (text: string, max: number, rest: string): string => {
  if (text.length <= max) return text;
  const note = `\n… (shortened; ${rest})`;
  return text.slice(0, Math.max(0, max - note.length)) + note;
};

/** The heading and lines of a section as the packet joins them; 0 for an empty one. */
const sectionSize = (lines: readonly string[]): number =>
  lines.length === 0 ? 0 : 60 + lines.reduce((n, l) => n + l.length + 1, 0);

/**
 * The lines that fit in `budget`, in order; when some don't, `more` says how many were left
 * out, as the last line.
 */
const fit = (
  lines: readonly string[],
  budget: number,
  more: (left: number) => string,
): string[] => {
  const kept: string[] = [];
  let used = 60 + SLACK;
  for (const line of lines) {
    if (used + line.length + 1 > budget) break;
    kept.push(line);
    used += line.length + 1;
  }
  const left = lines.length - kept.length;
  return left === 0 ? kept : [...kept, more(left)];
};

/**
 * The task packet (design §4.3): everything a session needs to work on the task, as Markdown,
 * at most `PACKET_TEXT_MAX` characters. `task_get` returns it; a new session's first message is
 * it, with what happened since the last session and the protocol reminder. When it would be
 * longer, the parts that matter most keep their room (header, brief, handoff, note, Needs you,
 * open asks, state) and the long lists are cut, each saying where the rest is.
 */
export const composeTaskPacket = (input: TaskPacketInput, forNewSession: boolean): string => {
  const { task } = input;
  const open = input.asks.filter((a) => a.answer === null);
  const answered = input.asks.filter((a) => a.answer !== null);
  // Stable: the standing notes first, then the rest oldest first.
  const cards = input.cards
    .filter((c) => !c.superseded)
    .sort((a, b) => standingRank(a) - standingRank(b));
  // Closed sub-tasks are only counted: a long-running task has hundreds, and every session
  // would start with the whole list.
  const children = input.children.filter((c) => c.lifecycle === 'open');
  const closedChildren = input.children.length - children.length;
  const brief = input.brief?.trim() ?? '';
  const header = [
    `# ${input.key} ${task.title}`,
    `Task id: ${task.id}. Lifecycle: ${task.lifecycle}${task.ownerReview ? ' (the owner reviews closing)' : ''}${task.review ? ', waiting for the owner to review your close' : ''}.`,
    ...(input.parent ? [`Parent: ${input.parent.key} ${input.parent.title}`] : []),
    ...(input.requester ? [`Requested by: ${input.requester.key} ${input.requester.title}`] : []),
  ];
  let budget =
    PACKET_TEXT_MAX -
    sectionSize(header) -
    (forNewSession
      ? PROTOCOL_REMINDER.length + TALK_INTRO.length + CONTINUE_REMINDER.length + 10
      : 0);
  /** A section of one block of text, cut to its cap and to what is left. */
  const block = (text: string, max: number, rest: string, quote: (t: string) => string) => {
    if (text.trim() === '') return [];
    const lines = [quote(clip(text, Math.max(0, Math.min(max, budget) - 60 - SLACK), rest))];
    budget -= sectionSize(lines);
    return lines;
  };
  /** A section of lines, cut to its cap and to what is left. */
  const list = (lines: readonly string[], max: number, more: (left: number) => string) => {
    const kept = fit(lines, Math.min(max, budget), more);
    budget -= sectionSize(kept);
    return kept;
  };
  const line = (text: string): string => clip(text, LINE_MAX, 'cut for length');

  // Highest priority first: each takes its room before the next is cut to what is left.
  const briefLines =
    brief === ''
      ? ['(no brief)']
      : block(
          brief,
          BRIEF_MAX,
          input.briefId === null
            ? 'the full brief is the task’s first note'
            : `read the full brief with ${RESOURCE_TOOL_NAMES.read} ${input.briefId}`,
          (t) => byAuthor(`${task.id}-brief`, input.briefAuthor, t),
        );
  const h = input.handoff;
  const handoffLines = h
    ? block(
        handoffText(h),
        HANDOFF_MAX,
        h.author === null
          ? `read the full handoff with ${RESOURCE_TOOL_NAMES.read} ${h.cardId}`
          : `read the full handoff with ${TASK_TOOL_NAMES.handoffLog}({handoffId: "${h.cardId}"})`,
        (t) => byAuthor(h.cardId, h.author, t),
      )
    : [];
  if (input.earlierHandoffs > 0) {
    handoffLines.push(
      `${handoffLines.length > 0 ? '\n' : ''}${String(input.earlierHandoffs)} earlier ` +
        `${input.earlierHandoffs === 1 ? 'handoff' : 'handoffs'} of this task: list, search and ` +
        `read them with ${TASK_TOOL_NAMES.handoffLog}({taskId: "${input.key}"}). Look there for ` +
        'something older before you ask the owner about it or work it out again.',
    );
  }
  // The newest messages first, shown oldest first.
  const talkLines = forNewSession
    ? list(
        input.talk
          .map((m, i) =>
            m.author === null
              ? `### The owner, ${m.at}\n\n${neutralised(m.text)}\n`
              : `### Reply, ${m.at}\n\n${quotedAgentText(`${task.id}-r${String(i)}`, m.author, m.text)}\n`,
          )
          .reverse(),
        TALK_SECTION_MAX,
        (n) => `(${String(n)} earlier messages left out)\n`,
      ).reverse()
    : [];
  const noteLines =
    forNewSession && input.note !== null
      ? block(input.note, NOTE_MAX, 'the note was longer', (t) => t)
      : [];
  const catchupLines = block(input.catchup, BLOCK_MAX, 'read it with task_get', (t) => t);
  const openLines = list(
    open.map((a) => line(askLine(a))),
    Infinity,
    (n) => `- ${String(n)} more open asks`,
  );
  const stateLines = block(task.state, BLOCK_MAX, 'the state was longer', (t) => t);
  const since = forNewSession ? input.since : null;
  // The newest messages first, shown oldest first.
  const messageLines = since
    ? list(
        since.messages
          .map(
            (m, i) =>
              `- ${m.at}:\n${quotedAgentText(
                `${task.id}-m${String(i)}`,
                m.from,
                clip(
                  m.text,
                  MESSAGE_MAX,
                  `session ${since.previousSession} received it whole: read it with ${PEER_TOOL_NAMES.read}`,
                ),
              )}`,
          )
          .reverse(),
        MESSAGES_MAX,
        (n) =>
          `- ${String(n)} earlier messages left out: session ${since.previousSession} received them; read them with ${PEER_TOOL_NAMES.read}`,
      ).reverse()
    : [];
  if (since !== null && since.handled > 0) {
    messageLines.unshift(
      `(${String(since.handled)} earlier messages from other agents are left out: the last session took them in.)`,
    );
  }
  const sinceAnswerLines = since
    ? list(
        since.answers.map((a) => line(askLine(a))),
        Infinity,
        (n) => `- ${String(n)} more answers`,
      )
    : [];
  const cardLines = list(
    cards.map((c) =>
      line(`- ${c.id} ${c.kind}${c.pinned ? ' (pinned)' : ''}: ${c.title} — ${c.summary}`),
    ),
    Infinity,
    (n) => `- ${String(n)} more cards: list them with ${RESOURCE_TOOL_NAMES.list}`,
  );
  const answeredLines = list(
    answered.map((a) => line(askLine(a))),
    Infinity,
    (n) => `- ${String(n)} earlier answered asks left out`,
  );
  const listChildren = (lifecycle: 'open' | 'closed'): string =>
    `${TASK_TOOL_NAMES.list}({taskId: "${input.key}", scope: "children", lifecycle: "${lifecycle}"})`;
  const childLines = list(
    children.map((c) => line(refLine(c))),
    Infinity,
    (n) => `- ${String(n)} more open sub-tasks: list them with ${listChildren('open')}`,
  );
  if (closedChildren > 0) {
    childLines.push(
      `- ${String(closedChildren)} closed: list them with ${listChildren('closed')}, read one with ${TASK_TOOL_NAMES.read}`,
    );
  }
  const waitLines = list(
    input.dependsOn.map((d) => line(refLine(d))),
    Infinity,
    (n) => `- ${String(n)} more`,
  );

  const lines = [
    ...header,
    ...section('Brief', briefLines),
    ...section('State', stateLines),
    ...section('Needs you', catchupLines),
    ...section('Cards', cardLines),
    ...section('Open asks', openLines),
    ...section('Answered asks', answeredLines),
    ...section('Sub-tasks', childLines),
    ...section('Waits for', waitLines),
    ...section('Answers since the last session', sinceAnswerLines),
    ...section('Messages since the last session', messageLines),
    ...section('Handoff from the last session', handoffLines),
    ...section('Note from whoever started this session', noteLines),
    ...section(
      'Conversation with the owner so far',
      talkLines.length === 0 ? [] : [TALK_INTRO, '', ...talkLines],
    ),
  ];
  if (forNewSession) lines.push('', PROTOCOL_REMINDER);
  if (talkLines.length > 0) lines.push('', CONTINUE_REMINDER);
  return lines.join('\n');
};
