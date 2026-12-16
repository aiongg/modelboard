import {
  BOARD_TOOL_NAMES,
  CARD_TOOL_NAMES,
  diffLabel,
  fileName,
  hostToolName,
  ItemId,
  ItemKind,
  noteFirstLine,
  RESOURCE_TOOL_NAMES,
  TaskId,
  type AgentEntry,
  type ToolResult,
} from '@modelboard/shared';

/**
 * A board item an agent created or changed the content of with the resource tools. Kind and title
 * come from the calls; null when no call said.
 */
export interface WrittenItem {
  readonly itemId: ItemId;
  readonly kind: ItemKind | null;
  readonly title: string | null;
  /** The task a create put it in, from the call's answer; null when the answer did not say. */
  readonly taskId: TaskId | null;
}

/** What one finished board tool call did to the board, as far as chips care. */
export type BoardWrite =
  | { readonly type: 'wrote'; readonly item: WrittenItem }
  | { readonly type: 'deleted'; readonly itemId: ItemId };

interface ToolCall {
  readonly name: string;
  readonly input: unknown;
  readonly result: ToolResult | null;
}

type Write = 'create' | 'update' | 'delete';

/**
 * The writing tools by name, with the field that holds the item's id in their arguments and
 * answers; transcripts of earlier releases hold the `board_*` and `card_*` names.
 */
const WRITES: ReadonlyMap<string, { write: Write; id: string }> = new Map(
  (
    [
      [RESOURCE_TOOL_NAMES, 'resourceId'],
      [BOARD_TOOL_NAMES, 'itemId'],
      [CARD_TOOL_NAMES, 'cardId'],
    ] as const
  ).flatMap(([names, id]) =>
    (['create', 'update', 'delete'] as const).map(
      (write) => [hostToolName(names[write]), { write, id }] as const,
    ),
  ),
);

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const parseJson = (text: string): Record<string, unknown> | null => {
  try {
    return asRecord(JSON.parse(text));
  } catch {
    return null;
  }
};

const itemIdOf = (value: unknown): ItemId | null => {
  const result = ItemId.safeParse(value);
  return result.success ? result.data : null;
};

const taskIdOf = (value: unknown): TaskId | null => {
  const result = TaskId.safeParse(value);
  return result.success ? result.data : null;
};

const kindOf = (value: unknown): ItemKind | null => {
  const result = ItemKind.safeParse(value);
  return result.success ? result.data : null;
};

/** The item's name from data a call wrote, the way the board names it; null when it holds none. */
const titleFrom = (kind: ItemKind | null, data: Record<string, unknown> | null): string | null => {
  const field = (name: string) => (typeof data?.[name] === 'string' ? data[name] : null);
  switch (kind) {
    case 'note': {
      const text = field('text');
      return text === null ? null : (noteFirstLine(text) ?? 'Empty note');
    }
    case 'github':
      return field('title') ?? field('repo');
    case 'file': {
      const path = field('path');
      return path === null ? null : fileName(path) || 'Project folder';
    }
    case 'diff': {
      const head = field('head');
      return head === null
        ? 'Diff Working tree'
        : `Diff ${diffLabel({ base: field('base'), head })}`;
    }
    default:
      return null;
  }
};

/**
 * Reads a resource tool call: a create, an update that changes content (not only a move or
 * resize), or a delete. Calls still running, failed calls and every other tool give null.
 */
export const boardWrite = ({ name, input, result }: ToolCall): BoardWrite | null => {
  const tool = WRITES.get(name);
  if (tool === undefined || result === null || result.isError) return null;
  const args = asRecord(input) ?? {};
  const answer = parseJson(result.text);
  switch (tool.write) {
    case 'create': {
      const itemId = itemIdOf(answer?.[tool.id]);
      if (itemId === null) return null;
      const kind = kindOf(answer?.['kind']) ?? kindOf(args['kind']);
      return {
        type: 'wrote',
        item: {
          itemId,
          kind,
          title: titleFrom(kind, asRecord(args['data'])),
          taskId: taskIdOf(answer?.['taskId']),
        },
      };
    }
    case 'update': {
      const itemId = itemIdOf(args[tool.id]);
      if (itemId === null || (args['data'] === undefined && args['edits'] === undefined)) {
        return null;
      }
      const kind = kindOf(answer?.['kind']);
      return {
        type: 'wrote',
        item: { itemId, kind, title: titleFrom(kind, asRecord(args['data'])), taskId: null },
      };
    }
    case 'delete': {
      const itemId = itemIdOf(args[tool.id]);
      return itemId === null ? null : { type: 'deleted', itemId };
    }
  }
};

/** The tasks whose resources the transcript's resource tool calls created. */
export const writtenTaskIds = (entries: readonly AgentEntry[]): TaskId[] => {
  const ids = new Set<TaskId>();
  for (const entry of entries) {
    if (entry.kind !== 'tool_call') continue;
    const write = boardWrite(entry);
    if (write?.type === 'wrote' && write.item.taskId !== null) ids.add(write.item.taskId);
  }
  return [...ids];
};
