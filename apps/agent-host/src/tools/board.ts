import {
  DomainError,
  kindHandler,
  StaleVersionError,
  TEXT_EDITS_MAX,
  TextEdit,
} from '@modelboard/core';
import type { BoardOperations } from '@modelboard/core';
import { ITEM_KINDS, ITEM_MAX_SIZE, ItemId, ItemKind } from '@modelboard/shared';
import type { AgentId } from '@modelboard/shared';
import { z } from 'zod';
import { defineHostTool } from '../runtime/agent-runtime.ts';
import type { HostTool, ToolOutcome } from '../runtime/agent-runtime.ts';

export const BOARD_TOOLS = {
  list: 'board_list',
  read: 'board_read',
  create: 'board_create',
  update: 'board_update',
  delete: 'board_delete',
} as const;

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

const kindDocs = handlers.map((h) => `${h.kind}: ${h.description}`).join('; ');

const creatable = handlers.flatMap((h) => (h.create ? [h.kind] : []));
const createDocs = handlers
  .flatMap((h) => (h.create ? [`${h.kind} { ${fieldDocs(h.create.input)} }`] : []))
  .join('; ');
const updateDocs = handlers
  .flatMap((h) => (h.updateData ? [`${h.kind} { ${fieldDocs(h.updateData)} }`] : []))
  .join('; ');
const deletable = handlers.filter((h) => h.deletable).map((h) => h.kind);
const details = handlers.flatMap((h) =>
  Object.entries(h.readDetails).map(([name, doc]) => ({ kind: h.kind, name, doc })),
);
const DetailName = z.enum(details.map((d) => d.name) as [string, ...string[]]);
const detailDocs = details.map((d) => `"${d.name}" (${d.kind}) ${d.doc}`).join('; ');

const listSpec = {
  name: BOARD_TOOLS.list,
  description:
    'List the windows and notes on your Modelboard board (your workspace). Each item has an ' +
    'itemId, kind, rect (world units) and a one-line summary; your own window has self: true. ' +
    `Kinds: ${kindDocs}.`,
  inputShape: {
    kinds: z.array(ItemKind).optional().describe('Only these kinds; default all'),
  },
};

const readSpec = {
  name: BOARD_TOOLS.read,
  description:
    'Read one item on your board: its content and its current version. Pass the version to ' +
    `${BOARD_TOOLS.update} when you change its data. Details: ${detailDocs}.`,
  inputShape: {
    itemId: ItemId,
    detail: DetailName.optional().describe('Include more than the default content'),
  },
};

const createSpec = {
  name: BOARD_TOOLS.create,
  description:
    'Put a new item on your board, by default to the right of your window, where the user sees ' +
    'it. Use a note for output the user should keep in view, such as a long list, plan or ' +
    `report, and keep it up to date with ${BOARD_TOOLS.update}. Use a file window to show the ` +
    'user a file you made, such as a screenshot or image you saved in the workspace folder. ' +
    `Data by kind: ${createDocs}. ` +
    'Returns the itemId and version.',
  inputShape: {
    kind: z.enum(creatable as [ItemKind, ...ItemKind[]]),
    data: z.record(z.string(), z.unknown()).describe('Fields for the kind, as listed above'),
    near: ItemId.optional().describe('Place it right of this item instead of your window'),
  },
};

const updateSpec = {
  name: BOARD_TOOLS.update,
  description:
    'Change an item on your board. `data` fields replace the item’s fields (a note’s text is ' +
    'replaced whole), and need the `version` from your last read, create or update of the ' +
    'item. If the user or another agent changed it since, nothing is written and you get the ' +
    'current content and version: merge your change into it and try again. `rect` moves or ' +
    `resizes the item. Editable data by kind: ${updateDocs}. Returns the new version (and the text length after edits).`,
  inputShape: {
    itemId: ItemId,
    version: z
      .string()
      .optional()
      .describe(
        'Version the data change is based on (a hash of the item’s data; moving it keeps it)',
      ),
    data: z.record(z.string(), z.unknown()).optional(),
    edits: z.array(TextEdit).min(1).max(TEXT_EDITS_MAX).optional(),
    rect: z
      .object({
        x: z.number().optional(),
        y: z.number().optional(),
        width: z.number().positive().max(ITEM_MAX_SIZE).optional(),
        height: z.number().positive().max(ITEM_MAX_SIZE).optional(),
      })
      .optional(),
  },
};

const deleteSpec = {
  name: BOARD_TOOLS.delete,
  description: `Remove an item from your board. Kinds that can be removed: ${deletable.join(', ')}.`,
  inputShape: { itemId: ItemId },
};

const SPECS: readonly { name: string; description: string; inputShape: z.ZodRawShape }[] = [
  listSpec,
  readSpec,
  createSpec,
  updateSpec,
  deleteSpec,
];

const ok = (value: unknown): ToolOutcome => ({ text: JSON.stringify(value) });

/** Domain errors become tool errors the agent can act on; anything else is the host's fault. */
const answering = async (work: () => Promise<ToolOutcome>): Promise<ToolOutcome> => {
  try {
    return await work();
  } catch (err) {
    if (err instanceof DomainError) return { text: err.message, isError: true };
    throw err;
  }
};

/** The board tools for one agent, run where the agent host's use cases are. */
export const boardTools = (board: BoardOperations, agentId: AgentId): HostTool[] => [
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
    handler: ({ kind, data, near }) =>
      answering(async () => ok(await board.create(agentId, { kind, data, near }))),
  }),
  defineHostTool({
    ...updateSpec,
    handler: ({ itemId, version, data, edits, rect }) =>
      answering(async () => {
        try {
          return ok(await board.update(agentId, itemId, { version, data, edits, rect }));
        } catch (err) {
          if (!(err instanceof StaleVersionError)) throw err;
          const current = await board.read(agentId, itemId);
          return {
            text:
              'Not written: the item changed since your version. Merge your change into the ' +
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

/** The board tools as a worker offers them: `run` asks the agent host to run one. */
export const forwardedBoardTools = (
  run: (name: string, args: unknown) => Promise<ToolOutcome>,
): HostTool[] =>
  SPECS.map((spec) => defineHostTool({ ...spec, handler: (args) => run(spec.name, args) }));
