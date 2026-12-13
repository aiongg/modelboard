import {
  HOST_MCP_SERVER,
  TASK_TOOL_NAMES,
  type AskId,
  type AskKind,
  type ItemId,
  type MessageSource,
  type TaskId,
  type ToolResult,
} from '@modelboard/shared';

/** A card a `report` call posted. */
export interface ReportedCard {
  /** Null until the call's result names it. */
  readonly cardId: ItemId | null;
  readonly kind: string;
  /** A title taken from the card's data, when it has one. */
  readonly title: string | null;
}

export interface AskLineOption {
  readonly id: string;
  readonly label: string;
  readonly consequence: string | null;
}

/**
 * A step of the task protocol, shown in the chat as one compact line instead of a tool row:
 * the calls of the task tools, and the messages the host composes for a session.
 */
export type ProtocolLine =
  | { readonly kind: 'report'; readonly state: string; readonly cards: readonly ReportedCard[] }
  | {
      readonly kind: 'ask';
      /** Null until the call's result names it. */
      readonly askId: AskId | null;
      readonly askKind: AskKind;
      readonly text: string;
      readonly options: readonly AskLineOption[];
      readonly defaultOptionId: string | null;
      readonly blocking: boolean;
    }
  | {
      readonly kind: 'close';
      /** Null: the session's own task. */
      readonly taskId: TaskId | null;
      readonly outcome: string;
      readonly summary: string;
      readonly evidence: readonly ItemId[];
    }
  | {
      readonly kind: 'created';
      readonly tasks: readonly { readonly taskId: TaskId; readonly key: string }[];
      /** The chat became the task's session. */
      readonly adopted: boolean;
    }
  | {
      readonly kind: 'show';
      readonly cardId: ItemId | null;
      readonly path: string | null;
      readonly from: number | null;
      readonly to: number | null;
      readonly note: string;
    }
  | { readonly kind: 'handoff'; readonly summary: string }
  /** A message the host routed from a sub-task or about an ask: its lines, shortened. */
  | { readonly kind: 'routed'; readonly lines: readonly string[] }
  /** The Stop hook sent a turn back once. */
  | { readonly kind: 'sentBack'; readonly reason: 'no_report' | 'prose_question' };

const PREFIX = `mcp__${HOST_MCP_SERVER}__`;

const bareName = (name: string): string =>
  name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name;

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {});

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const textOrNull = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null;

const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

const numberOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** The JSON a host tool answered with; empty when there is none or it is not an object. */
const resultFields = (result: ToolResult | null): Fields => {
  if (result === null) return {};
  try {
    return fieldsOf(JSON.parse(result.text));
  } catch {
    return {};
  }
};

export const firstLine = (value: string): string =>
  value
    .split('\n')
    .find((line) => line.trim() !== '')
    ?.trim() ?? '';

/** The fields of a card's data that name it, in the order they are tried. */
const TITLE_FIELDS = ['title', 'claim', 'caption', 'command', 'summary', 'text', 'note'];

const cardTitle = (data: Fields): string | null => {
  for (const field of TITLE_FIELDS) {
    const value = textOrNull(data[field]);
    if (value !== null) return firstLine(value);
  }
  return null;
};

/**
 * The line a task tool call shows as; null for any other tool, a call made inside a sub-agent,
 * and a call that failed (it stays a tool row, so the error can be read).
 */
export const protocolToolLine = (
  name: string,
  input: unknown,
  result: ToolResult | null,
): ProtocolLine | null => {
  if (result?.isError === true) return null;
  const fields = fieldsOf(input);
  const answer = resultFields(result);
  switch (bareName(name)) {
    case TASK_TOOL_NAMES.report: {
      const posted = list(answer['cards']).map(fieldsOf);
      return {
        kind: 'report',
        state: text(fields['state']),
        cards: list(fields['cards']).map((card, i) => {
          const c = fieldsOf(card);
          return {
            cardId: (textOrNull(posted[i]?.['cardId']) as ItemId | null) ?? null,
            kind: text(c['kind']) || 'card',
            title: cardTitle(fieldsOf(c['data'])),
          };
        }),
      };
    }
    case TASK_TOOL_NAMES.ask:
      return {
        kind: 'ask',
        askId: textOrNull(answer['askId']) as AskId | null,
        askKind: (textOrNull(fields['kind']) ?? 'question') as AskKind,
        text: text(fields['text']),
        options: list(fields['options']).map((option, i) => {
          const o = fieldsOf(option);
          return {
            id: textOrNull(o['id']) ?? String.fromCharCode(97 + i),
            label: text(o['label']),
            consequence: textOrNull(o['consequence']),
          };
        }),
        defaultOptionId: textOrNull(fields['default']),
        blocking: fields['blocking'] === true,
      };
    case TASK_TOOL_NAMES.close:
      return {
        kind: 'close',
        taskId: textOrNull(fields['taskId']) as TaskId | null,
        outcome: text(fields['outcome']),
        summary: text(fields['summary']),
        evidence: list(fields['evidence']).filter((e) => typeof e === 'string') as ItemId[],
      };
    case TASK_TOOL_NAMES.create: {
      const created = list(answer['created']).map(fieldsOf);
      return {
        kind: 'created',
        tasks: created.flatMap((c) => {
          const taskId = textOrNull(c['taskId']);
          const key = textOrNull(c['key']);
          return taskId && key ? [{ taskId: taskId as TaskId, key }] : [];
        }),
        adopted: fields['adopt'] === true,
      };
    }
    case TASK_TOOL_NAMES.show: {
      const range = fieldsOf(fields['range']);
      return {
        kind: 'show',
        cardId: textOrNull(fields['cardId']) as ItemId | null,
        path: textOrNull(fields['path']),
        from: numberOrNull(range['from']),
        to: numberOrNull(range['to']),
        note: text(fields['note']),
      };
    }
    case TASK_TOOL_NAMES.handoff:
      return { kind: 'handoff', summary: text(fields['summary']) };
    default:
      return null;
  }
};

/** What Claude Code puts before the reason a Stop hook gave for holding a turn. */
const STOP_HOOK_FEEDBACK = 'Stop hook feedback:';

/** The start of the agent host's reason for a question asked in prose (`QUESTION_REASON`). */
const QUESTION_REASON_START = 'Questions to the owner go through ask()';

/** First lines of the messages the agent host's task router composes. */
const ROUTED_STARTS = [
  /^Updates on sub-tasks of your task:/,
  /^Sub-task \S+ ".*" asks you \(ask /,
  /^Your ask \S+ \(".*"\) was answered by /,
];

/** Lines of a routed message that only tell the agent what to do next. */
const ROUTED_INSTRUCTION = /^(Read one with |Answer with |Options:$)/;

/**
 * The line a user message shows as: the Stop hook's feedback (which a reloaded transcript has
 * as a message from the user), and the messages the host routes between tasks. Null for
 * anything else, which keeps its bubble.
 */
export const protocolMessageLine = (
  messageText: string,
  source: MessageSource,
): ProtocolLine | null => {
  const trimmed = messageText.trimStart();
  if (source === 'user' && trimmed.startsWith(STOP_HOOK_FEEDBACK)) {
    return {
      kind: 'sentBack',
      reason: trimmed.includes(QUESTION_REASON_START) ? 'prose_question' : 'no_report',
    };
  }
  if (!ROUTED_STARTS.some((start) => start.test(trimmed))) return null;
  const lines = trimmed
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !ROUTED_INSTRUCTION.test(line))
    .map((line) => line.replace(/^- /, ''));
  return { kind: 'routed', lines };
};

/**
 * The first message of a task session: the task packet the host composed (`# KEY Title`, then
 * `Task id: …`).
 */
export const isTaskPacket = (messageText: string): boolean =>
  /^# \S+ [^\n]*\nTask id: /.test(messageText);
