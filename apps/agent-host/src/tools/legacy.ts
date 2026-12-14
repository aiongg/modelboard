import { TEXT_EDITS_MAX, TextEdit } from '@modelboard/core';
import type { BoardOperations } from '@modelboard/core';
import {
  BOARD_TOOL_NAMES,
  CARD_TOOL_NAMES,
  isCanvasKind,
  ItemId,
  ItemKind,
  RESOURCE_TOOL_NAMES,
  TaskId,
} from '@modelboard/shared';
import type { AgentId } from '@modelboard/shared';
import { z } from 'zod';
import { defineHostTool } from '../runtime/agent-runtime.ts';
import type { HostTool } from '../runtime/agent-runtime.ts';
import { answering, creatable, DetailName, ok, updateOrStale } from './resources.ts';
import type { TaskBinding } from './task-binding.ts';

/*
 * Earlier releases offered the resource tools as `board_*` (the whole project; in a chat, the
 * Notes to-do) and `card_*` (one task's cards). Their workers keep calling those names, with
 * those arguments and answers, so the host still runs them; new workers do not offer them.
 * Arguments earlier releases sent for positions on a canvas (`near`, `rect`) are dropped.
 */

/** The names the host runs only for workers on earlier releases. */
export const LEGACY_TOOL_NAMES: ReadonlySet<string> = new Set([
  ...Object.values(BOARD_TOOL_NAMES),
  ...Object.values(CARD_TOOL_NAMES),
]);

const formerly = (name: string): string => `What earlier releases called ${name}.`;

const CARDS = { cardsOnly: true } as const;
const postable = (kind: ItemKind): boolean => kind !== 'handoff' && kind !== 'pointer';
const edit = {
  version: z.string().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  edits: z.array(TextEdit).min(1).max(TEXT_EDITS_MAX).optional(),
};

const boardTools = (board: BoardOperations, binding: TaskBinding): HostTool[] => {
  const agentId: AgentId = binding.agentId;
  return [
    defineHostTool({
      name: BOARD_TOOL_NAMES.list,
      description: formerly(RESOURCE_TOOL_NAMES.list),
      inputShape: { kinds: z.array(ItemKind).optional() },
      handler: ({ kinds }) => answering(async () => ok(await board.list(agentId, { kinds }))),
    }),
    defineHostTool({
      name: BOARD_TOOL_NAMES.read,
      description: formerly(RESOURCE_TOOL_NAMES.read),
      inputShape: { itemId: ItemId, detail: DetailName.optional() },
      handler: ({ itemId, detail }) =>
        answering(async () => ok(await board.read(agentId, itemId, detail))),
    }),
    defineHostTool({
      name: BOARD_TOOL_NAMES.create,
      description: formerly(RESOURCE_TOOL_NAMES.create),
      inputShape: {
        kind: z.enum(creatable.filter(isCanvasKind) as [ItemKind, ...ItemKind[]]),
        data: z.record(z.string(), z.unknown()),
      },
      handler: ({ kind, data }) =>
        answering(async () => {
          const taskId = await board.defaultCardTask(agentId);
          return ok({ ...(await binding.postCard(taskId, { kind, data })), taskId });
        }),
    }),
    defineHostTool({
      name: BOARD_TOOL_NAMES.update,
      description: formerly(RESOURCE_TOOL_NAMES.update),
      inputShape: { itemId: ItemId, ...edit },
      handler: ({ itemId, version, data, edits }) =>
        answering(async () => {
          if (data === undefined && edits === undefined) {
            // A move or resize: cards have no position.
            const current = await board.read(agentId, itemId);
            return ok({ itemId, kind: current.kind, version: current.version });
          }
          return updateOrStale(board, agentId, itemId, { version, data, edits }, {});
        }),
    }),
    defineHostTool({
      name: BOARD_TOOL_NAMES.delete,
      description: formerly(RESOURCE_TOOL_NAMES.delete),
      inputShape: { itemId: ItemId },
      handler: ({ itemId }) =>
        answering(async () => ok({ deleted: await board.delete(agentId, itemId) })),
    }),
  ];
};

const cardTools = (board: BoardOperations, binding: TaskBinding): HostTool[] => {
  const agentId: AgentId = binding.agentId;
  return [
    defineHostTool({
      name: CARD_TOOL_NAMES.list,
      description: formerly(RESOURCE_TOOL_NAMES.list),
      inputShape: { taskId: TaskId.optional() },
      handler: ({ taskId }) =>
        answering(async () => {
          const task = taskId ?? (await binding.ownTask());
          return ok({ cards: await board.listCards(agentId, [task]) });
        }),
    }),
    defineHostTool({
      name: CARD_TOOL_NAMES.read,
      description: formerly(RESOURCE_TOOL_NAMES.read),
      inputShape: { cardId: ItemId, detail: DetailName.optional() },
      handler: ({ cardId, detail }) =>
        answering(async () => ok(await board.read(agentId, cardId, detail, CARDS))),
    }),
    defineHostTool({
      name: CARD_TOOL_NAMES.create,
      description: formerly(RESOURCE_TOOL_NAMES.create),
      inputShape: {
        kind: z.enum(creatable.filter(postable) as [ItemKind, ...ItemKind[]]),
        data: z.record(z.string(), z.unknown()),
        taskId: TaskId.optional(),
        pinned: z.boolean().optional(),
        supersedes: ItemId.optional(),
      },
      handler: ({ kind, data, taskId, pinned, supersedes }) =>
        answering(async () => {
          const task = taskId ?? (await binding.ownTask());
          await binding.mayWrite(task);
          const ref = await binding.postCard(task, { kind, data, pinned, supersedes });
          return ok({ cardId: ref.itemId, kind: ref.kind, version: ref.version });
        }),
    }),
    defineHostTool({
      name: CARD_TOOL_NAMES.update,
      description: formerly(RESOURCE_TOOL_NAMES.update),
      inputShape: { cardId: ItemId, ...edit },
      handler: ({ cardId, version, data, edits }) =>
        answering(async () => {
          await binding.mayWriteCard(cardId);
          return updateOrStale(board, agentId, cardId, { version, data, edits }, CARDS);
        }),
    }),
    defineHostTool({
      name: CARD_TOOL_NAMES.delete,
      description: formerly(RESOURCE_TOOL_NAMES.delete),
      inputShape: { cardId: ItemId },
      handler: ({ cardId }) =>
        answering(async () => {
          await binding.mayWriteCard(cardId);
          return ok({ deleted: await board.delete(agentId, cardId, CARDS) });
        }),
    }),
  ];
};

/** The `board_*` and `card_*` tools, which only workers on earlier releases call. */
export const legacyTools = (board: BoardOperations, binding: TaskBinding): HostTool[] => [
  ...boardTools(board, binding),
  ...cardTools(board, binding),
];
