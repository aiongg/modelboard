import { AgentId, quotedAgentText } from '@modelboard/shared';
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

export interface TaskPacketInput {
  task: Task;
  key: string;
  brief: string | null;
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
  since: { answers: readonly Ask[]; messages: readonly PacketMessage[] } | null;
  handoff: (HandoffData & { author: string | null; cardId: string }) | null;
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
 * The task packet (design §4.3): everything a session needs to work on the task, as Markdown.
 * `task_get` returns it; a new session's first message is it, with what happened since the last
 * session, the last handoff and the protocol reminder.
 */
export const composeTaskPacket = (input: TaskPacketInput, forNewSession: boolean): string => {
  const { task } = input;
  const open = input.asks.filter((a) => a.answer === null);
  const answered = input.asks.filter((a) => a.answer !== null);
  // Stable: the standing notes first, then the rest oldest first.
  const cards = input.cards
    .filter((c) => !c.superseded)
    .sort((a, b) => standingRank(a) - standingRank(b));
  const brief = input.brief?.trim() ?? '';
  const lines = [
    `# ${input.key} ${task.title}`,
    `Task id: ${task.id}. Lifecycle: ${task.lifecycle}${task.ownerReview ? ' (the owner reviews closing)' : ''}${task.review ? ', waiting for the owner to review your close' : ''}.`,
    ...(input.parent ? [`Parent: ${input.parent.key} ${input.parent.title}`] : []),
    ...(input.requester ? [`Requested by: ${input.requester.key} ${input.requester.title}`] : []),
    ...section('Brief', [
      brief === '' ? '(no brief)' : byAuthor(`${task.id}-brief`, input.briefAuthor, brief),
    ]),
    ...section('State', task.state.trim() === '' ? [] : [task.state]),
    ...section('Needs you', input.catchup.trim() === '' ? [] : [input.catchup]),
    ...section(
      'Cards',
      cards.map(
        (c) => `- ${c.id} ${c.kind}${c.pinned ? ' (pinned)' : ''}: ${c.title} — ${c.summary}`,
      ),
    ),
    ...section('Open asks', open.map(askLine)),
    ...section('Answered asks', answered.map(askLine)),
    ...section('Sub-tasks', input.children.map(refLine)),
    ...section('Waits for', input.dependsOn.map(refLine)),
  ];
  if (forNewSession) {
    const since = input.since;
    lines.push(
      ...section('Answers since the last session', since ? since.answers.map(askLine) : []),
      ...section(
        'Messages since the last session',
        since
          ? since.messages.map(
              (m, i) =>
                `- ${m.at}:\n${quotedAgentText(`${task.id}-m${String(i)}`, m.from, m.text)}`,
            )
          : [],
      ),
    );
    if (input.handoff) {
      const h = input.handoff;
      lines.push(
        ...section('Handoff from the last session', [
          byAuthor(
            h.cardId,
            h.author,
            [
              h.summary,
              '',
              `Next step: ${h.nextStep}`,
              ...h.openQuestions.map((q) => `- Open question: ${q}`),
            ].join('\n'),
          ),
        ]),
      );
    }
    if (input.note !== null && input.note.trim() !== '') {
      lines.push(...section('Note from whoever started this session', [input.note]));
    }
    lines.push('', PROTOCOL_REMINDER);
  }
  return lines.join('\n');
};
