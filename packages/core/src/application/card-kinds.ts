import {
  CARD_LINE_MAX,
  CARD_TEXT_MAX,
  FINDING_CONFIDENCES,
  fileName,
  HANDOFF_QUESTIONS_MAX,
  MOCKUP_HTML_MAX,
  NOT_A_CARD,
  normalizeFilePath,
  TEST_OUTCOMES,
  WebUrl,
} from '@modelboard/shared';
import type {
  FindingItem,
  HandoffItem,
  ImageItem,
  ItemKind,
  LineRange,
  LinkItem,
  MockupItem,
  PointerItem,
  TestResultItem,
} from '@modelboard/shared';
import { ItemId } from '@modelboard/shared';
import { z } from 'zod';
import { InvalidInputError } from '../domain/errors.ts';
import type { KindCreateContext, KindHandler } from './board-kinds.ts';
import { readImageForAgent, readSelectionForAgent } from './files.ts';

/** Handlers of the kinds that exist only as a task's cards (design §2.4). */

const SUMMARY_MAX = 80;

const clip = (text: string, max = SUMMARY_MAX): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

const firstLine = (text: string): string => text.split('\n').find((l) => l.trim() !== '') ?? '';

/** The item fields every card kind's builder shares; card fields are set by the caller. */
const base = <K extends ItemKind>(kind: K, ctx: KindCreateContext) => ({
  id: ctx.itemId,
  boardId: ctx.boardId,
  kind,
  x: ctx.rect.x,
  y: ctx.rect.y,
  width: ctx.rect.width,
  height: ctx.rect.height,
  z: ctx.z,
  ...NOT_A_CARD,
  createdAt: ctx.now,
  updatedAt: ctx.now,
});

const projectPath = (raw: string, root: string): string => {
  const path = normalizeFilePath(raw, root);
  if (path === null) throw new InvalidInputError(`${raw} is not inside the project folder`);
  return path;
};

const Line = (what: string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(CARD_LINE_MAX)
    .describe(`${what}, up to ${String(CARD_LINE_MAX)} characters`);
const Markdown = (what: string) =>
  z
    .string()
    .max(CARD_TEXT_MAX)
    .describe(`${what}, Markdown, up to ${String(CARD_TEXT_MAX)}`);

const FindingInput = z.strictObject({
  claim: Line('What you found, one sentence'),
  evidence: Markdown('What shows it: commands run, output, file:line references'),
  confidence: z
    .enum(FINDING_CONFIDENCES)
    .optional()
    .describe(`How sure you are: ${FINDING_CONFIDENCES.join(', ')}`),
});

const finding: KindHandler<FindingItem, typeof FindingInput> = {
  kind: 'finding',
  description: 'a finding: a claim and the evidence for it (counts as evidence for closing)',
  summary: (item) => clip(item.data.claim),
  title: (item) => clip(item.data.claim),
  readDetails: {},
  read: (item) => Promise.resolve(item.data),
  attachmentText: (item) =>
    Promise.resolve(
      [
        `Finding: ${item.data.claim}`,
        ...(item.data.confidence ? [`Confidence: ${item.data.confidence}`] : []),
        '',
        item.data.evidence,
      ].join('\n'),
    ),
  create: {
    input: FindingInput,
    build: (input, ctx) => ({
      ...base('finding', ctx),
      data: {
        claim: input.claim,
        evidence: input.evidence,
        confidence: input.confidence ?? null,
      },
    }),
  },
  updateData: FindingInput.partial(),
  deletable: true,
};

const ImageInput = z.strictObject({
  path: z
    .string()
    .describe('An image file in the project folder, relative to it or absolute (png, jpg, …)'),
  caption: z.string().max(CARD_LINE_MAX).describe('What the image shows'),
});

const ImageUpdate = z.strictObject({
  path: z
    .string()
    .transform((path, ctx) => {
      const normalized = path.startsWith('/') ? null : normalizeFilePath(path, '/');
      if (normalized === null) {
        ctx.addIssue({ code: 'custom', message: 'Give a path relative to the project folder' });
        return z.NEVER;
      }
      return normalized;
    })
    .optional()
    .describe('An image file relative to the project folder'),
  caption: ImageInput.shape.caption.optional(),
});

const image: KindHandler<ImageItem, typeof ImageInput> = {
  kind: 'image',
  description: 'an image saved in the project folder, such as a screenshot, with a caption',
  summary: (item) => clip(`${item.data.path}${item.data.caption ? `: ${item.data.caption}` : ''}`),
  title: (item) => clip(item.data.caption || fileName(item.data.path)),
  readDetails: {},
  read: (item) => Promise.resolve(item.data),
  attachmentText: (item) =>
    Promise.resolve(`Image ${item.data.path}${item.data.caption ? `: ${item.data.caption}` : ''}`),
  attachmentImage: (item, ctx) => readImageForAgent(ctx.fs, ctx.projectPath, item.data.path),
  create: {
    input: ImageInput,
    build: (input, ctx) => ({
      ...base('image', ctx),
      data: { path: projectPath(input.path, ctx.projectPath), caption: input.caption },
    }),
  },
  updateData: ImageUpdate,
  deletable: true,
};

const MockupInput = z.strictObject({
  title: Line('What the mockup shows'),
  html: z
    .string()
    .min(1)
    .max(MOCKUP_HTML_MAX)
    .describe(
      `A complete, self-contained HTML page (inline CSS and scripts, no network), up to ${String(MOCKUP_HTML_MAX)} characters; shown sandboxed`,
    ),
});

const mockup: KindHandler<MockupItem, typeof MockupInput> = {
  kind: 'mockup',
  description: 'an HTML mockup the owner opens in a sandboxed viewer',
  summary: (item) => clip(`${item.data.title} (${String(item.data.html.length)} chars of HTML)`),
  title: (item) => clip(item.data.title),
  readDetails: { html: 'adds the page’s HTML' },
  read: (item, detail) =>
    Promise.resolve(
      detail === 'html' ? item.data : { title: item.data.title, htmlLength: item.data.html.length },
    ),
  attachmentText: (item) => Promise.resolve(`Mockup: ${item.data.title}\n\n${item.data.html}`),
  create: {
    input: MockupInput,
    build: (input, ctx) => ({ ...base('mockup', ctx), data: input }),
  },
  updateData: MockupInput.partial(),
  deletable: true,
};

const Count = z.number().int().min(0);

const TestResultInput = z.strictObject({
  command: Line('The command you ran'),
  outcome: z.enum(TEST_OUTCOMES).describe(`${TEST_OUTCOMES.join(', ')}`),
  passed: Count.describe('Tests that passed'),
  failed: Count.describe('Tests that failed'),
  skipped: Count.optional().describe('Tests skipped; default 0'),
  summary: Markdown('Failures with file:line, and anything else worth reading').optional(),
});

const testCounts = (data: TestResultItem['data']): string =>
  `${String(data.passed)} passed, ${String(data.failed)} failed` +
  (data.skipped > 0 ? `, ${String(data.skipped)} skipped` : '');

const testResult: KindHandler<TestResultItem, typeof TestResultInput> = {
  kind: 'test_result',
  description: 'the result of a test or check run (counts as evidence for closing)',
  summary: (item) => clip(`${item.data.outcome}: ${testCounts(item.data)} (${item.data.command})`),
  title: (item) => clip(`Tests ${item.data.outcome}: ${testCounts(item.data)}`),
  readDetails: {},
  read: (item) => Promise.resolve(item.data),
  attachmentText: (item) =>
    Promise.resolve(
      [
        `$ ${item.data.command}`,
        `${item.data.outcome}: ${testCounts(item.data)}`,
        ...(item.data.summary ? ['', item.data.summary] : []),
      ].join('\n'),
    ),
  create: {
    input: TestResultInput,
    build: (input, ctx) => ({
      ...base('test_result', ctx),
      data: {
        command: input.command,
        outcome: input.outcome,
        passed: input.passed,
        failed: input.failed,
        skipped: input.skipped ?? 0,
        summary: input.summary ?? '',
      },
    }),
  },
  updateData: TestResultInput.partial(),
  deletable: true,
};

const HandoffInput = z.strictObject({
  summary: Markdown('What was done and where things stand'),
  nextStep: Markdown('What the next session should do first'),
  openQuestions: z
    .array(Line('A question still open'))
    .max(HANDOFF_QUESTIONS_MAX)
    .optional()
    .describe(`Questions still open, up to ${String(HANDOFF_QUESTIONS_MAX)}`),
});

export const handoffText = (data: HandoffItem['data']): string =>
  [
    data.summary,
    '',
    `Next step: ${data.nextStep}`,
    ...(data.openQuestions.length > 0
      ? ['', 'Open questions:', ...data.openQuestions.map((q) => `- ${q}`)]
      : []),
  ].join('\n');

const handoffKind: KindHandler<HandoffItem, typeof HandoffInput> = {
  kind: 'handoff',
  description: 'what a session left the next one when it handed off',
  summary: (item) => clip(`Handoff: ${firstLine(item.data.nextStep)}`),
  title: (item) => clip(`Handoff: ${firstLine(item.data.nextStep)}`),
  readDetails: {},
  read: (item) => Promise.resolve(item.data),
  attachmentText: (item) => Promise.resolve(handoffText(item.data)),
  create: {
    input: HandoffInput,
    build: (input, ctx) => ({
      ...base('handoff', ctx),
      data: {
        summary: input.summary,
        nextStep: input.nextStep,
        openQuestions: input.openQuestions ?? [],
      },
    }),
  },
  updateData: HandoffInput.partial(),
  deletable: false,
};

const LinkInput = z.strictObject({
  url: WebUrl,
  title: Line('What the page is'),
  note: z.string().max(CARD_LINE_MAX).optional().describe('Why it matters'),
});

const link: KindHandler<LinkItem, typeof LinkInput> = {
  kind: 'link',
  description: 'a link to a web page',
  summary: (item) => clip(`${item.data.title} (${item.data.url})`),
  title: (item) => clip(item.data.title),
  readDetails: {},
  read: (item) => Promise.resolve(item.data),
  attachmentText: (item) =>
    Promise.resolve(
      `${item.data.title}: ${item.data.url}${item.data.note ? `\n${item.data.note}` : ''}`,
    ),
  create: {
    input: LinkInput,
    build: (input, ctx) => ({
      ...base('link', ctx),
      data: { url: input.url, title: input.title, note: input.note ?? '' },
    }),
  },
  updateData: LinkInput.partial(),
  deletable: true,
};

const Range = z
  .object({ from: z.number().int().min(1), to: z.number().int().min(1) })
  .refine((r) => r.from <= r.to, 'from is after to')
  .describe('Lines from and to, 1-based and inclusive');

const PointerInput = z.strictObject({
  cardId: ItemId.optional().describe('The card to point at; give this or path'),
  path: z
    .string()
    .optional()
    .describe('A file in the project folder, relative to it or absolute; give this or cardId'),
  range: Range.optional(),
  note: z.string().max(CARD_LINE_MAX).describe('What the owner should see there'),
});

const rangeText = (range: LineRange | null): string =>
  range === null
    ? ''
    : range.from === range.to
      ? `:${String(range.from)}`
      : `:${String(range.from)}-${String(range.to)}`;

const pointerPlace = (item: PointerItem): string => {
  const { target } = item.data;
  return target.kind === 'card'
    ? `card ${target.cardId}${rangeText(target.range)}`
    : `${target.path}${rangeText(target.range)}`;
};

const pointer: KindHandler<PointerItem, typeof PointerInput> = {
  kind: 'pointer',
  description: 'a pointer at a card or lines of a file, left by show',
  summary: (item) => clip(`${pointerPlace(item)}: ${item.data.note}`),
  title: (item) => clip(item.data.note || pointerPlace(item)),
  readDetails: {},
  read: (item) => Promise.resolve(item.data),
  attachmentText: async (item, ctx) => {
    const { target } = item.data;
    const head = `${pointerPlace(item)}: ${item.data.note}`;
    if (target.kind !== 'file' || target.range === null) return head;
    const lines = await readSelectionForAgent(ctx.fs, ctx.projectPath, target.path, target.range);
    return `${head}\n\n${lines}`;
  },
  create: {
    input: PointerInput,
    build: (input, ctx) => {
      if ((input.cardId === undefined) === (input.path === undefined)) {
        throw new InvalidInputError('Point at a cardId or a path, not both');
      }
      const range = input.range ?? null;
      return {
        ...base('pointer', ctx),
        data: {
          target:
            input.cardId === undefined
              ? { kind: 'file', path: projectPath(input.path ?? '', ctx.projectPath), range }
              : { kind: 'card', cardId: input.cardId, range },
          note: input.note,
        },
      };
    },
  },
  updateData: z.strictObject({ note: PointerInput.shape.note.optional() }),
  deletable: true,
};

export const CARD_KIND_HANDLERS = {
  finding,
  image,
  mockup,
  test_result: testResult,
  handoff: handoffKind,
  link,
  pointer,
};
