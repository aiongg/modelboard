import { z } from 'zod';
import { ProjectFilePath } from './fs.ts';
import { ItemId } from './ids.ts';

/**
 * Data of the kinds that exist only as a task's cards (design §2.4). Like every kind, each is
 * validated on every read and write; the canvas does not show them.
 */

export const CARD_TEXT_MAX = 100_000;
export const CARD_LINE_MAX = 2_000;

const Line = z.string().trim().min(1).max(CARD_LINE_MAX);
const Markdown = z.string().max(CARD_TEXT_MAX);

/** Whole lines, 1-based and inclusive. */
export const LineRange = z
  .object({ from: z.number().int().min(1), to: z.number().int().min(1) })
  .refine((r) => r.from <= r.to, 'from is after to');
export type LineRange = z.infer<typeof LineRange>;

export const FINDING_CONFIDENCES = ['low', 'medium', 'high'] as const;

/** A claim and what supports it. */
export const FindingData = z.object({
  claim: Line,
  evidence: Markdown,
  confidence: z.enum(FINDING_CONFIDENCES).nullable().default(null),
});
export type FindingData = z.infer<typeof FindingData>;

/** A picture saved in the project folder, such as a screenshot. */
export const ImageData = z.object({
  path: ProjectFilePath,
  caption: z.string().max(CARD_LINE_MAX),
});
export type ImageData = z.infer<typeof ImageData>;

export const MOCKUP_HTML_MAX = 500_000;

/** A self-contained HTML page, shown sandboxed. */
export const MockupData = z.object({
  title: Line,
  html: z.string().min(1).max(MOCKUP_HTML_MAX),
});
export type MockupData = z.infer<typeof MockupData>;

export const TEST_OUTCOMES = ['passed', 'failed', 'error'] as const;

/** One run of a test or check command. */
export const TestResultData = z.object({
  command: Line,
  outcome: z.enum(TEST_OUTCOMES),
  passed: z.number().int().min(0),
  failed: z.number().int().min(0),
  skipped: z.number().int().min(0).default(0),
  /** Failures and anything else worth reading, Markdown. */
  summary: Markdown.default(''),
});
export type TestResultData = z.infer<typeof TestResultData>;

export const HANDOFF_QUESTIONS_MAX = 20;

/** What a session that hands off leaves the next one. */
export const HandoffData = z.object({
  summary: Markdown,
  nextStep: Markdown,
  openQuestions: z.array(Line).max(HANDOFF_QUESTIONS_MAX).default([]),
  /** What the session was in the middle of, with the owner or in the work. */
  inProgress: Markdown.optional(),
  /** The owner's instructions that still hold, quoted. */
  ownerInstructions: Markdown.optional(),
  decisions: Markdown.optional(),
  mustRead: Markdown.optional(),
  warnings: Markdown.optional(),
});
export type HandoffData = z.infer<typeof HandoffData>;

/** The first line of `text` with something to say, without its list, heading and bold marks. */
const plainFirstLine = (text: string): string | undefined =>
  text
    .split('\n')
    .map((line) => line.replace(/^(?:[#>\s]|[-*]\s|\d+\.\s)+|\*\*|`/g, '').trim())
    .find((line) => line !== '');

/**
 * A handoff in one line: what it was in the middle of, else its next step. Not its summary: those
 * of one task mostly begin alike.
 */
export const handoffTitle = ({ inProgress, nextStep }: HandoffData): string =>
  plainFirstLine(inProgress ?? '') ?? `Next: ${plainFirstLine(nextStep) ?? '…'}`;

export const WebUrl = z
  .url({ protocol: /^https?$/ })
  .max(CARD_LINE_MAX)
  .describe('An http or https address');

/** A web page. */
export const LinkData = z.object({
  url: WebUrl,
  title: Line,
  note: z.string().max(CARD_LINE_MAX).default(''),
});
export type LinkData = z.infer<typeof LinkData>;

/** A spot `show` pointed the owner at: a card, or lines of a file in the project. */
export const PointerTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('card'), cardId: ItemId, range: LineRange.nullable().default(null) }),
  z.object({
    kind: z.literal('file'),
    path: ProjectFilePath,
    range: LineRange.nullable().default(null),
  }),
]);
export type PointerTarget = z.infer<typeof PointerTarget>;

export const PointerData = z.object({
  target: PointerTarget,
  note: z.string().max(CARD_LINE_MAX),
});
export type PointerData = z.infer<typeof PointerData>;
