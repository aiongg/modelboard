import {
  BOARD_TOOL_NAMES,
  diffLabel,
  fileName,
  hostToolName,
  ItemId,
  ItemKind,
  noteFirstLine,
  type ToolResult,
} from '@modelboard/shared';

/**
 * A board item an agent created or changed the content of with the board tools. Kind and title
 * come from the calls; null when no call said.
 */
export interface WrittenItem {
  readonly itemId: ItemId;
  readonly kind: ItemKind | null;
  readonly title: string | null;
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

const CREATE = hostToolName(BOARD_TOOL_NAMES.create);
const UPDATE = hostToolName(BOARD_TOOL_NAMES.update);
const DELETE = hostToolName(BOARD_TOOL_NAMES.delete);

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
      return path === null ? null : fileName(path) || 'Workspace folder';
    }
    case 'diff': {
      const head = field('head');
      return head === null
        ? 'Diff Working tree'
        : `Diff ${diffLabel({ base: field('base'), head })}`;
    }
    case 'agent':
    case null:
      return null;
  }
};

/**
 * Reads a board tool call: a create, an update that changes content (not only a move or
 * resize), or a delete. Calls still running, failed calls and every other tool give null.
 */
export const boardWrite = ({ name, input, result }: ToolCall): BoardWrite | null => {
  if (result === null || result.isError) return null;
  const args = asRecord(input) ?? {};
  const answer = parseJson(result.text);
  switch (name) {
    case CREATE: {
      const itemId = itemIdOf(answer?.['itemId']);
      if (itemId === null) return null;
      const kind = kindOf(answer?.['kind']) ?? kindOf(args['kind']);
      return {
        type: 'wrote',
        item: { itemId, kind, title: titleFrom(kind, asRecord(args['data'])) },
      };
    }
    case UPDATE: {
      const itemId = itemIdOf(args['itemId']);
      if (itemId === null || (args['data'] === undefined && args['edits'] === undefined)) {
        return null;
      }
      const kind = kindOf(answer?.['kind']);
      return {
        type: 'wrote',
        item: { itemId, kind, title: titleFrom(kind, asRecord(args['data'])) },
      };
    }
    case DELETE: {
      const itemId = itemIdOf(args['itemId']);
      return itemId === null ? null : { type: 'deleted', itemId };
    }
    default:
      return null;
  }
};
