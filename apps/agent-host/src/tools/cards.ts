import { StaleVersionError, TEXT_EDITS_MAX, TextEdit } from '@modelboard/core';
import type { BoardOperations } from '@modelboard/core';
import { CARD_TOOL_NAMES, ItemId, TaskId } from '@modelboard/shared';
import type { AgentId, ItemKind } from '@modelboard/shared';
import { z } from 'zod';
import { defineHostTool } from '../runtime/agent-runtime.ts';
import type { HostTool, ToolOutcome } from '../runtime/agent-runtime.ts';
import {
  answering,
  createDocsFor,
  creatable,
  DetailName,
  detailDocs,
  ok,
  updateDocs,
} from './board.ts';
import type { TaskBinding } from './task-binding.ts';

/** Kinds agents post with `card_create`; handoff and pointer cards come from their tools. */
const postable = (kind: ItemKind): boolean => kind !== 'handoff' && kind !== 'pointer';

const taskInput = TaskId.optional().describe('A task of your project; default your own task');

export const CARD_SPECS = {
  list: {
    name: CARD_TOOL_NAMES.list,
    description:
      'List the cards of your task (or another task of your project): id, kind, version, ' +
      'one-line summary, pinned, and the card it supersedes.',
    inputShape: { taskId: taskInput },
  },
  read: {
    name: CARD_TOOL_NAMES.read,
    description:
      'Read one card: its content and version. Pass the version to card_update when you change ' +
      `its data. Details: ${detailDocs}.`,
    inputShape: {
      cardId: ItemId,
      detail: DetailName.optional().describe('Include more than the default content'),
    },
  },
  create: {
    name: CARD_TOOL_NAMES.create,
    description:
      'Post a card on your task: a result the owner keeps (note, finding, test result, diff, ' +
      'image, mockup, link, file…). A task keeps three short notes, `# Brief`, `# Plan` (a ' +
      '`- [ ]` checklist) and `# Open questions`, each under about 30 lines: create each once, ' +
      `then change it with ${CARD_TOOL_NAMES.update}. A long document (report, research, spec) ` +
      "goes in a file in the project's `.thoughts/` folder, posted as a file card, not as a " +
      'note; so does any other file you wrote that the owner should see. `supersedes` ' +
      'replaces an older card of the same task with this newer version. ' +
      `Data by kind: ${createDocsFor(postable)}. Returns the cardId and version.`,
    inputShape: {
      kind: z.enum(creatable.filter(postable) as [ItemKind, ...ItemKind[]]),
      data: z.record(z.string(), z.unknown()).describe('Fields for the kind, as listed above'),
      taskId: taskInput,
      pinned: z.boolean().optional().describe('Show it first among the task’s cards'),
      supersedes: ItemId.optional().describe('The card this one replaces'),
    },
  },
  update: {
    name: CARD_TOOL_NAMES.update,
    description:
      'Change a card, such as ticking a step in your task’s Plan note (`- [ ]` to `- [x]`) or ' +
      'removing an answered question from its Open questions note. `data` fields replace the ' +
      'card’s fields and need the `version` from ' +
      'your last read, create or update; a note also takes find-and-replace `edits`. If ' +
      'someone changed it since, nothing is written and you get the current content and ' +
      `version. Editable data by kind: ${updateDocs}.`,
    inputShape: {
      cardId: ItemId,
      version: z.string().optional().describe('Version the data change is based on'),
      data: z.record(z.string(), z.unknown()).optional(),
      edits: z.array(TextEdit).min(1).max(TEXT_EDITS_MAX).optional(),
    },
  },
  delete: {
    name: CARD_TOOL_NAMES.delete,
    description: 'Remove a card that is wrong or no longer useful. Prefer superseding a result.',
    inputShape: { cardId: ItemId },
  },
} as const;

const CARDS = { cardsOnly: true } as const;

/** The card tools: today's board tools, scoped to the cards of a task. */
export const cardTools = (board: BoardOperations, binding: TaskBinding): HostTool[] => {
  const agentId: AgentId = binding.agentId;
  return [
    defineHostTool({
      ...CARD_SPECS.list,
      handler: ({ taskId }) =>
        answering(async () => {
          const task = taskId ?? (await binding.ownTask());
          return ok({ cards: await board.listCards(agentId, [task]) });
        }),
    }),
    defineHostTool({
      ...CARD_SPECS.read,
      handler: ({ cardId, detail }) =>
        answering(async () => ok(await board.read(agentId, cardId, detail, CARDS))),
    }),
    defineHostTool({
      ...CARD_SPECS.create,
      handler: ({ kind, data, taskId, pinned, supersedes }) =>
        answering(async () => {
          const task = taskId ?? (await binding.ownTask());
          await binding.mayWrite(task);
          const ref = await binding.postCard(task, { kind, data, pinned, supersedes });
          return ok({ cardId: ref.itemId, kind: ref.kind, version: ref.version });
        }),
    }),
    defineHostTool({
      ...CARD_SPECS.update,
      handler: ({ cardId, version, data, edits }) =>
        answering(async () => {
          await binding.mayWriteCard(cardId);
          try {
            return ok(await board.update(agentId, cardId, { version, data, edits }, CARDS));
          } catch (err) {
            if (!(err instanceof StaleVersionError)) throw err;
            const current = await board.read(agentId, cardId, undefined, CARDS);
            return {
              text:
                'Not written: the card changed since your version. Merge your change into the ' +
                `current content and update again with its version. Current: ${JSON.stringify(current)}`,
              isError: true,
            };
          }
        }),
    }),
    defineHostTool({
      ...CARD_SPECS.delete,
      handler: ({ cardId }) =>
        answering(async () => {
          await binding.mayWriteCard(cardId);
          return ok({ deleted: await board.delete(agentId, cardId, CARDS) });
        }),
    }),
  ];
};

interface ForwardedSpec {
  name: string;
  description: string;
  inputShape: z.ZodRawShape;
}

/** The card tools as a worker offers them. */
export const forwardedCardTools = (
  run: (name: string, args: unknown) => Promise<ToolOutcome>,
): HostTool[] =>
  (Object.values(CARD_SPECS) as readonly ForwardedSpec[]).map((spec) =>
    defineHostTool({ ...spec, handler: (args) => run(spec.name, args) }),
  );
