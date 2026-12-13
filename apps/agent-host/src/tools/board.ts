import {
  DomainError,
  kindHandler,
  StaleVersionError,
  TEXT_EDITS_MAX,
  TextEdit,
} from '@modelboard/core';
import type { BoardOperations } from '@modelboard/core';
import {
  BOARD_TOOL_NAMES,
  CARD_TOOL_NAMES,
  isCanvasKind,
  ITEM_KINDS,
  ItemId,
  ItemKind,
} from '@modelboard/shared';
import type { AgentId } from '@modelboard/shared';
import { z } from 'zod';
import { defineHostTool } from '../runtime/agent-runtime.ts';
import type { HostTool, ToolOutcome } from '../runtime/agent-runtime.ts';
import type { TaskBinding } from './task-binding.ts';

const handlers = ITEM_KINDS.map(kindHandler);

/** `name (optional): description` for each field of a kind's input schema. */
const fieldDocs = (schema: z.ZodObject): string =>
  Object.entries(schema.shape as Record<string, z.ZodType>)
    .map(([name, field]) => {
      const optional = field.safeParse(undefined).success ? ' (optional)' : '';
      // `.partial()` wraps described fields in an undescribed optional.
      const inner = field instanceof z.ZodOptional ? (field.unwrap() as z.ZodType) : field;
      return `${name}${optional}: ${field.description ?? inner.description ?? ''}`;
    })
    .join('; ');

export const kindDocs = handlers.map((h) => `${h.kind}: ${h.description}`).join('; ');

export const creatable = handlers.flatMap((h) => (h.create ? [h.kind] : []));
/** What `board_create` makes: the kinds it has always taken; `card_create` takes more. */
const canvasCreatable = creatable.filter(isCanvasKind);
/** Create fields of the kinds `keep` accepts, for tool descriptions. */
export const createDocsFor = (keep: (kind: ItemKind) => boolean): string =>
  handlers
    .flatMap((h) =>
      h.create && keep(h.kind) ? [`${h.kind} { ${fieldDocs(h.create.input)} }`] : [],
    )
    .join('; ');
const canvasCreateDocs = createDocsFor(isCanvasKind);
export const createDocs = handlers
  .flatMap((h) => (h.create ? [`${h.kind} { ${fieldDocs(h.create.input)} }`] : []))
  .join('; ');
export const updateDocs = handlers
  .flatMap((h) => (h.updateData ? [`${h.kind} { ${fieldDocs(h.updateData)} }`] : []))
  .join('; ');
const deletable = handlers.filter((h) => h.deletable).map((h) => h.kind);
const details = handlers.flatMap((h) =>
  Object.entries(h.readDetails).map(([name, doc]) => ({ kind: h.kind, name, doc })),
);
export const DetailName = z.enum(details.map((d) => d.name) as [string, ...string[]]);
export const detailDocs = details.map((d) => `"${d.name}" (${d.kind}) ${d.doc}`).join('; ');

/*
 * The board tools came before tasks and stay for workers on earlier releases. They work on the
 * cards of every task of the caller's project; `card_*` are the same, scoped to one task.
 * Arguments earlier releases sent for positions on a canvas (`near`, `rect`) are dropped.
 */

const listSpec = {
  name: BOARD_TOOL_NAMES.list,
  description:
    'List the cards of every task of your project: itemId, kind, version, taskId and a ' +
    `one-line summary. For one task's cards, use ${CARD_TOOL_NAMES.list}. Kinds: ${kindDocs}.`,
  inputShape: {
    kinds: z.array(ItemKind).optional().describe('Only these kinds; default all'),
  },
};

const readSpec = {
  name: BOARD_TOOL_NAMES.read,
  description:
    'Read one card of your project: its content and its current version. Pass the version to ' +
    `${BOARD_TOOL_NAMES.update} when you change its data. Details: ${detailDocs}.`,
  inputShape: {
    itemId: ItemId,
    detail: DetailName.optional().describe('Include more than the default content'),
  },
};

const createSpec = {
  name: BOARD_TOOL_NAMES.create,
  description:
    'Post a card where the owner finds it: on your task, or in a chat on the project’s ' +
    '"Notes" to-do. Use a note for output the owner should keep, such as a long list, plan or ' +
    `report, and keep it up to date with ${BOARD_TOOL_NAMES.update}. Use a file card to show ` +
    'the owner a file you made, such as a screenshot or image you saved in the project folder. ' +
    `On a task, ${CARD_TOOL_NAMES.create} does the same and takes more kinds. ` +
    `Data by kind: ${canvasCreateDocs}. Returns the itemId, version and taskId.`,
  inputShape: {
    kind: z.enum(canvasCreatable as [ItemKind, ...ItemKind[]]),
    data: z.record(z.string(), z.unknown()).describe('Fields for the kind, as listed above'),
  },
};

const updateSpec = {
  name: BOARD_TOOL_NAMES.update,
  description:
    'Change a card of your project. `data` fields replace the card’s fields (a note’s text is ' +
    'replaced whole), and need the `version` from your last read, create or update of the ' +
    'card; a note also takes find-and-replace `edits`. If the owner or another agent changed ' +
    'it since, nothing is written and you get the current content and version: merge your ' +
    `change into it and try again. Editable data by kind: ${updateDocs}. Returns the new ` +
    'version (and the text length after edits).',
  inputShape: {
    itemId: ItemId,
    version: z.string().optional().describe('Version the data change is based on'),
    data: z.record(z.string(), z.unknown()).optional(),
    edits: z.array(TextEdit).min(1).max(TEXT_EDITS_MAX).optional(),
  },
};

const deleteSpec = {
  name: BOARD_TOOL_NAMES.delete,
  description: `Remove a card of your project. Kinds that can be removed: ${deletable.join(', ')}.`,
  inputShape: { itemId: ItemId },
};

const SPECS: readonly { name: string; description: string; inputShape: z.ZodRawShape }[] = [
  listSpec,
  readSpec,
  createSpec,
  updateSpec,
  deleteSpec,
];

export const ok = (value: unknown): ToolOutcome => ({ text: JSON.stringify(value) });

/** Domain errors become tool errors the agent can act on; anything else is the host's fault. */
export const answering = async (work: () => Promise<ToolOutcome>): Promise<ToolOutcome> => {
  try {
    return await work();
  } catch (err) {
    if (err instanceof DomainError) return { text: err.message, isError: true };
    throw err;
  }
};

/** The board tools for one agent, run where the agent host's use cases are. */
export const boardTools = (board: BoardOperations, binding: TaskBinding): HostTool[] => {
  const agentId: AgentId = binding.agentId;
  return [
    defineHostTool({
      ...listSpec,
      handler: ({ kinds }) => answering(async () => ok(await board.list(agentId, { kinds }))),
    }),
    defineHostTool({
      ...readSpec,
      handler: ({ itemId, detail }) =>
        answering(async () => ok(await board.read(agentId, itemId, detail))),
    }),
    defineHostTool({
      ...createSpec,
      handler: ({ kind, data }) =>
        answering(async () => {
          const taskId = await board.defaultCardTask(agentId);
          return ok({ ...(await binding.postCard(taskId, { kind, data })), taskId });
        }),
    }),
    defineHostTool({
      ...updateSpec,
      handler: ({ itemId, version, data, edits }) =>
        answering(async () => {
          if (data === undefined && edits === undefined) {
            // A move or resize from an earlier release: cards have no position.
            const current = await board.read(agentId, itemId);
            return ok({ itemId, kind: current.kind, version: current.version });
          }
          try {
            return ok(await board.update(agentId, itemId, { version, data, edits }));
          } catch (err) {
            if (!(err instanceof StaleVersionError)) throw err;
            const current = await board.read(agentId, itemId);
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
      ...deleteSpec,
      handler: ({ itemId }) =>
        answering(async () => ok({ deleted: await board.delete(agentId, itemId) })),
    }),
  ];
};

/** The board tools as a worker offers them: `run` asks the agent host to run one. */
export const forwardedBoardTools = (
  run: (name: string, args: unknown) => Promise<ToolOutcome>,
): HostTool[] =>
  SPECS.map((spec) => defineHostTool({ ...spec, handler: (args) => run(spec.name, args) }));
