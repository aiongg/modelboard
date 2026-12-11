import type { AgentEntry } from '@modelboard/shared';
import { toolInputSummary } from './toolSummary.ts';
import type { LiveDelta, PermissionRequestEntry } from './transcript.ts';

/** On-screen size below which chat body text stops being comfortable to read. */
export const READABLE_TEXT_PX = 11;

/**
 * The board zoom below which large screens cover every window with an overview card: the
 * zoom at which chat body text (`chatTextPx` CSS pixels) would render under `READABLE_TEXT_PX`.
 */
export const overviewBelowZoom = (chatTextPx: number): number =>
  READABLE_TEXT_PX / (chatTextPx > 0 ? chatTextPx : 16);

/** What an agent's overview card shows under its title and status. */
export interface CardDetail {
  /** `request`: a permission request or question waits for the user; `reply`: the agent's text. */
  readonly kind: 'request' | 'reply';
  readonly text: string;
}

/** Enough of a reply to fill the largest card; the card shows its end. */
const MAX_DETAIL_CHARS = 600;

const asRecord = (input: unknown): Record<string, unknown> =>
  typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};

/** The first question of a question tool's input (`questions: [{ question }]`), if any. */
const firstQuestion = (input: unknown): string | null => {
  const questions = asRecord(input)['questions'];
  if (!Array.isArray(questions)) return null;
  const question = asRecord(questions[0])['question'];
  return typeof question === 'string' && question.trim() !== '' ? question.trim() : null;
};

const requestText = (entry: PermissionRequestEntry): string => {
  const question = firstQuestion(entry.input);
  if (question) return question;
  const head = entry.title ?? `Allow ${entry.toolName}?`;
  const summary = toolInputSummary(entry.toolName, entry.input);
  return summary ? `${head}\n${summary}` : head;
};

/**
 * Markdown as plain lines: no fences, heading marks, emphasis, link targets or blank lines, so
 * every line of the card is one text line high.
 */
export const plainText = (markdown: string): string =>
  markdown
    .split('\n')
    .filter((line) => !/^\s*(```|~~~)/.test(line) && !/^\s*([-*_]\s*){3,}$/.test(line))
    .map((line) =>
      line
        .replace(/^\s*#{1,6}\s+/, '')
        .replace(/^\s*>\s?/, '')
        .replace(/^(\s*)[-*+]\s+/, '$1• ')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/(\*\*|__|\*|`)/g, '')
        .trim(),
    )
    .filter((line) => line !== '')
    .join('\n');

/** The end of `text`, cut at a word boundary. */
const tail = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const cut = text.slice(text.length - max);
  const space = cut.search(/\s/);
  return `…${space >= 0 && space < 40 ? cut.slice(space + 1) : cut}`;
};

/**
 * What waits for the user, or else the end of the agent's last reply (the text it is streaming,
 * while it does). Null when the loaded transcript has neither.
 */
export const agentCardDetail = (
  entries: readonly AgentEntry[],
  delta: LiveDelta | null,
): CardDetail | null => {
  let reply: string | null = delta?.kind === 'text' && delta.text.trim() !== '' ? delta.text : null;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry?.kind === 'permission_request' && entry.decision === 'pending') {
      return { kind: 'request', text: requestText(entry) };
    }
    if (reply === null && entry?.kind === 'assistant_text' && entry.text.trim() !== '') {
      reply = entry.text;
    }
  }
  if (reply === null) return null;
  const text = plainText(tail(reply, MAX_DETAIL_CHARS * 2));
  return text === '' ? null : { kind: 'reply', text: tail(text, MAX_DETAIL_CHARS) };
};
