import {
  BoardItem,
  DIFF_DEFAULT_DATA,
  FILE_DEFAULT_DATA,
  ITEM_KIND_SPECS,
  NOTE_DEFAULT_DATA,
  NOT_A_CARD,
} from '@modelboard/shared';
import type {
  AgentId,
  AgentItem,
  BoardId,
  CreateBoardItemInput,
  ItemId,
  ItemKind,
  ProjectEvent,
  Rect,
  Size,
  Timestamp,
  UpdateBoardItemPatch,
} from '@modelboard/shared';
import { z } from 'zod';
import { InvalidInputError } from './errors.ts';

/** Sizes below the kind's minimum are raised to it rather than rejected. */
export const clampSize = (kind: ItemKind, size: Size): Size => {
  const min = ITEM_KIND_SPECS[kind].minSize;
  return { width: Math.max(min.width, size.width), height: Math.max(min.height, size.height) };
};

export const nextZ = (maxZ: number | null): number => (maxZ ?? 0) + 1;

/**
 * A window created by the browser, with defaults for what the input leaves out; `defaults` is
 * the kind's size for new windows.
 */
export const buildCreatedItem = (
  boardId: BoardId,
  input: CreateBoardItemInput,
  defaults: Size,
  z: number,
  now: Timestamp,
): BoardItem => {
  const base = {
    id: input.id,
    boardId,
    x: input.x ?? 0,
    y: input.y ?? 0,
    ...clampSize(input.kind, {
      width: input.width ?? defaults.width,
      height: input.height ?? defaults.height,
    }),
    z: input.z ?? z,
    taskId: input.taskId ?? null,
    pinned: input.pinned ?? false,
    sourceSessionId: input.sourceSessionId ?? null,
    supersedesId: input.supersedesId ?? null,
    createdAt: now,
    updatedAt: now,
  };
  switch (input.kind) {
    case 'note':
      return {
        ...base,
        kind: 'note',
        data: {
          text: input.data?.text ?? NOTE_DEFAULT_DATA.text,
          color: input.data?.color ?? NOTE_DEFAULT_DATA.color,
          ...(input.data?.source && { source: input.data.source }),
        },
      };
    case 'file':
      return {
        ...base,
        kind: 'file',
        data: {
          path: input.data?.path ?? FILE_DEFAULT_DATA.path,
          ...(input.data?.line != null && { line: input.data.line }),
          ...(input.data?.selection != null && { selection: input.data.selection }),
          ...(input.data?.sidebar && { sidebar: input.data.sidebar }),
        },
      };
    case 'diff':
      return {
        ...base,
        kind: 'diff',
        data: {
          base: input.data?.base ?? DIFF_DEFAULT_DATA.base,
          head: input.data?.head ?? DIFF_DEFAULT_DATA.head,
          path: input.data?.path ?? DIFF_DEFAULT_DATA.path,
        },
      };
    case 'github':
      return { ...base, kind: 'github', data: input.data };
  }
};

export const buildAgentItem = (
  boardId: BoardId,
  id: ItemId,
  agentId: AgentId,
  rect: Rect,
  z: number,
  now: Timestamp,
): AgentItem => ({
  id,
  boardId,
  kind: 'agent',
  x: rect.x,
  y: rect.y,
  ...clampSize('agent', rect),
  z,
  data: { agentId },
  ...NOT_A_CARD,
  createdAt: now,
  updatedAt: now,
});

/** Applies absolute values; `data` merges field by field and must satisfy the kind's schema. */
export const applyItemPatch = (
  item: BoardItem,
  patch: UpdateBoardItemPatch,
  now: Timestamp,
): BoardItem => {
  if (patch.data !== undefined && !ITEM_KIND_SPECS[item.kind].dataEditable) {
    throw new InvalidInputError(`The data of a ${item.kind} item cannot be changed`);
  }
  const next = {
    ...item,
    x: patch.x ?? item.x,
    y: patch.y ?? item.y,
    ...clampSize(item.kind, {
      width: patch.width ?? item.width,
      height: patch.height ?? item.height,
    }),
    z: patch.z ?? item.z,
    taskId: patch.taskId === undefined ? item.taskId : patch.taskId,
    pinned: patch.pinned ?? item.pinned,
    data: { ...item.data, ...patch.data },
    updatedAt: now,
  };
  const parsed = BoardItem.safeParse(next);
  if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
  return parsed.data;
};

/**
 * The events that tell clients an item was written: a task's card goes out as `card.upserted`
 * and never onto the canvas, so an item that became a card leaves the canvas.
 */
export const itemUpserted = (item: BoardItem, before?: BoardItem): ProjectEvent[] => {
  if (item.taskId === null) return [{ type: 'board.item_upserted', item }];
  const card: ProjectEvent = { type: 'card.upserted', item };
  return before && before.taskId === null
    ? [{ type: 'board.item_deleted', itemId: item.id }, card]
    : [card];
};
