import type { QuestionAnswers } from '@modelboard/shared';

/** One question of an `AskUserQuestion` call. */
export interface AskQuestion {
  readonly question: string;
  /** A short chip label; empty when the call gave none. */
  readonly header: string;
  readonly options: readonly { readonly label: string; readonly description: string }[];
  readonly multiSelect: boolean;
}

/** What the owner chose for one question: option labels, and "Other" with its text when on. */
export interface QuestionChoice {
  readonly picked: readonly string[];
  /** Null while "Other" is not chosen. */
  readonly other: string | null;
}

const NO_CHOICE: QuestionChoice = { picked: [], other: null };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The questions of an `AskUserQuestion` call's input; null when it holds none it can show. */
export const askQuestions = (input: unknown): AskQuestion[] | null => {
  const raw = isRecord(input) ? input['questions'] : undefined;
  if (!Array.isArray(raw)) return null;
  const questions = raw.flatMap((q): AskQuestion[] => {
    if (!isRecord(q) || text(q['question']) === '') return [];
    const options = Array.isArray(q['options']) ? q['options'] : [];
    return [
      {
        question: text(q['question']),
        header: text(q['header']),
        options: options.flatMap((o) =>
          isRecord(o) && text(o['label']) !== ''
            ? [{ label: text(o['label']), description: text(o['description']) }]
            : [],
        ),
        multiSelect: q['multiSelect'] === true,
      },
    ];
  });
  return questions.length > 0 ? questions : null;
};

/** Picks or unpicks `label`: a single-choice question holds one option, which ends "Other". */
export const toggleOption = (
  question: AskQuestion,
  choice: QuestionChoice,
  label: string,
): QuestionChoice => {
  if (!question.multiSelect) return { picked: [label], other: null };
  const picked = choice.picked.includes(label)
    ? choice.picked.filter((l) => l !== label)
    : [...choice.picked, label];
  return { ...choice, picked };
};

/** Turns "Other" on or off: on a single-choice question it replaces the option picked. */
export const toggleOther = (question: AskQuestion, choice: QuestionChoice): QuestionChoice => {
  if (choice.other !== null) return { ...choice, other: null };
  return { picked: question.multiSelect ? choice.picked : [], other: '' };
};

/** The answer to one question: labels in the order the options are listed, then "Other". */
const answerOf = (question: AskQuestion, choice: QuestionChoice): string => {
  const labels = question.options.map((o) => o.label).filter((l) => choice.picked.includes(l));
  const other = choice.other?.trim() ?? '';
  return [...labels, ...(other === '' ? [] : [other])].join(', ');
};

/**
 * The answers to send, by question text (several options joined with ", "); null until every
 * question has one.
 */
export const questionAnswers = (
  questions: readonly AskQuestion[],
  choices: readonly QuestionChoice[],
): QuestionAnswers | null => {
  const answers: Record<string, string> = {};
  for (const [i, question] of questions.entries()) {
    const answer = answerOf(question, choices[i] ?? NO_CHOICE);
    if (answer === '') return null;
    answers[question.question] = answer;
  }
  return answers;
};

/** The choices kept in a draft, one per question; none chosen where the draft has nothing. */
export const parseChoices = (draft: string, count: number): QuestionChoice[] => {
  const saved = ((): unknown => {
    try {
      return draft === '' ? null : JSON.parse(draft);
    } catch {
      return null;
    }
  })();
  const list = Array.isArray(saved) ? saved : [];
  return Array.from({ length: count }, (_, i) => {
    const c: unknown = list[i];
    if (!isRecord(c)) return NO_CHOICE;
    const picked = Array.isArray(c['picked'])
      ? c['picked'].filter((l): l is string => typeof l === 'string')
      : [];
    return { picked, other: typeof c['other'] === 'string' ? c['other'] : null };
  });
};

/** The draft that keeps `choices`; empty when nothing is chosen. */
export const serializeChoices = (choices: readonly QuestionChoice[]): string =>
  choices.every((c) => c.picked.length === 0 && c.other === null) ? '' : JSON.stringify(choices);
