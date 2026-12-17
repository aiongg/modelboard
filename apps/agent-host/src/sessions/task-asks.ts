import { z } from 'zod';
import { APPROVAL_OPTION_IDS } from '@modelboard/shared';
import type { AskAnswer, AskOption, WorkerTaskSignal } from '@modelboard/shared';
import type { PermissionAnswer, PermissionAsk } from '../runtime/agent-runtime.ts';

/** How a request that waits on the owner shows as an ask on the session's task (design §2.5). */
export type AskContent = Pick<
  Extract<WorkerTaskSignal, { kind: 'ask_opened' }>,
  'askKind' | 'text' | 'options'
>;

const TEXT_MAX = 20_000;
const INPUT_PREVIEW_MAX = 4_000;
const LABEL_MAX = 500;
const CONSEQUENCE_MAX = 2_000;

const { allow: ALLOW_OPTION, deny: DENY_OPTION } = APPROVAL_OPTION_IDS;

/** A tool permission request: allow or deny, with what the tool would do. */
export const approvalAsk = (ask: PermissionAsk): AskContent => {
  const input = JSON.stringify(ask.input, null, 2);
  const preview =
    input.length > INPUT_PREVIEW_MAX ? `${input.slice(0, INPUT_PREVIEW_MAX)}\n…` : input;
  const parts = [
    ask.title ?? `Allow ${ask.toolName}?`,
    ...(ask.reason === null ? [] : [ask.reason]),
    `\`\`\`json\n${preview}\n\`\`\``,
  ];
  return {
    askKind: 'approval',
    text: parts.join('\n\n').slice(0, TEXT_MAX),
    options: [
      { id: ALLOW_OPTION, label: 'Allow', consequence: null },
      { id: DENY_OPTION, label: 'Deny', consequence: null },
    ],
  };
};

const UserQuestion = z.object({
  question: z.string().min(1),
  header: z.string().optional(),
  options: z
    .array(z.object({ label: z.string().min(1), description: z.string().optional() }))
    .default([]),
  multiSelect: z.boolean().optional(),
});
type UserQuestion = z.infer<typeof UserQuestion>;

/** The questions of an `AskUserQuestion` call; null when its input is not as expected. */
export const userQuestions = (input: Record<string, unknown>): UserQuestion[] | null => {
  const parsed = z.array(UserQuestion).min(1).safeParse(input['questions']);
  return parsed.success ? parsed.data : null;
};

const optionsOf = (question: UserQuestion): AskOption[] =>
  question.options.slice(0, 6).map((o, i) => ({
    id: String(i + 1),
    label: o.label.slice(0, LABEL_MAX),
    consequence: o.description ? o.description.slice(0, CONSEQUENCE_MAX) : null,
  }));

/**
 * One question becomes a question ask with its options. Several share one ask answered in
 * text: an ask holds one question.
 */
export const questionAsk = (questions: readonly UserQuestion[]): AskContent => {
  const [only] = questions;
  if (questions.length === 1 && only) {
    return {
      askKind: 'question',
      text: only.question.slice(0, TEXT_MAX),
      options: optionsOf(only),
    };
  }
  const text = questions
    .map((q, i) => {
      const options = q.options.map((o) => `   - ${o.label}`).join('\n');
      return `${String(i + 1)}. ${q.question}${options === '' ? '' : `\n${options}`}`;
    })
    .join('\n');
  return { askKind: 'question', text: text.slice(0, TEXT_MAX), options: [] };
};

/** `AskUserQuestion`'s `answers` (by question text) from the owner's answer to the ask. */
export const questionAnswers = (
  questions: readonly UserQuestion[],
  answer: AskAnswer,
): Record<string, string> => {
  const [only] = questions;
  const text = answer.text.trim();
  if (questions.length === 1 && only) {
    const label = optionsOf(only).find((o) => o.id === answer.optionId)?.label ?? null;
    const reply = label === null ? text : text === '' ? label : `${label}: ${text}`;
    return { [only.question]: reply };
  }
  return Object.fromEntries(questions.map((q) => [q.question, text]));
};

/**
 * The ask's answer for answers given in the chat: one question's chosen option, or its text;
 * several questions as one text, a line each.
 */
export const answeredAsk = (
  questions: readonly UserQuestion[],
  answers: Readonly<Record<string, string>>,
): AskAnswer => {
  const [only] = questions;
  if (questions.length === 1 && only) {
    const reply = answers[only.question] ?? '';
    const option = optionsOf(only).find((o) => o.label === reply);
    return option
      ? { optionId: option.id, text: '' }
      : { optionId: null, text: reply.slice(0, TEXT_MAX) };
  }
  const text = questions.map((q) => `${q.question} ${answers[q.question] ?? '—'}`).join('\n');
  return { optionId: null, text: text.slice(0, TEXT_MAX) };
};

/** The ask's answer that matches how the request was settled outside the ask. */
export const settledAnswer = (kind: AskContent['askKind'], answer: PermissionAnswer): AskAnswer => {
  if (kind === 'approval') {
    return answer.behavior === 'allow'
      ? { optionId: ALLOW_OPTION, text: '' }
      : { optionId: DENY_OPTION, text: answer.message };
  }
  return {
    optionId: null,
    text: answer.behavior === 'allow' ? 'Dismissed in the permission prompt.' : answer.message,
  };
};
