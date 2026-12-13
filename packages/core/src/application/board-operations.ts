import { createHash } from 'node:crypto';
import {
  defaultItemSize,
  isCanvasKind,
  newItemId,
  ORIGIN_ANCHOR,
  placeInRowRightOf,
} from '@modelboard/shared';
import type {
  Agent,
  AgentId,
  BoardItem,
  ItemId,
  ItemKind,
  Rect,
  ProjectId,
  TaskId,
} from '@modelboard/shared';
import { z } from 'zod';
import { applyItemPatch, nextZ, itemUpserted } from '../domain/board-item.ts';
import { InvalidInputError, NotFoundError, StaleVersionError } from '../domain/errors.ts';
import type { Repositories } from '../domain/ports.ts';
import { kindHandler, TEXT_EDITS_MAX } from './board-kinds.ts';
import type { TextEdit } from './board-kinds.ts';
import type { CoreDeps } from './deps.ts';

/** An item as the board operations report it. `version` changes on every write. */
export interface BoardItemRef {
  itemId: ItemId;
  kind: ItemKind;
  version: string;
  rect: Rect;
}

export interface BoardListing {
  project: { id: ProjectId; path: string };
  items: (BoardItemRef & { summary: string; self?: true })[];
}

export interface BoardReadResult extends BoardItemRef {
  content: object;
}

export interface BoardCreateInput {
  kind: ItemKind;
  data: unknown;
  /** Item to place the new one next to; defaults to the caller's window. */
  near?: ItemId | undefined;
  /** Makes the item a card of a task of the caller's project, posted by the caller. */
  card?: CardFields | undefined;
}

export interface CardFields {
  taskId: TaskId;
  pinned?: boolean | undefined;
  /** A card of the same task that the new one replaces as a newer version. */
  supersedesId?: ItemId | undefined;
}

/** A card as the card operations list it. */
export interface CardListing extends BoardItemRef {
  taskId: TaskId;
  summary: string;
  pinned: boolean;
  supersedesId: ItemId | null;
}

/** Limits read, update and delete to a task's cards. */
export interface ItemScope {
  cardsOnly?: boolean;
}

export interface BoardUpdateInput {
  /** Required with `data`: the version the change is based on. Optional with `edits`. */
  version?: string | undefined;
  data?: Record<string, unknown> | undefined;
  /** Find-and-replace edits for kinds that support them; applied to the current text. */
  edits?: readonly TextEdit[] | undefined;
  rect?: { [K in keyof Rect]?: number | undefined } | undefined;
}

export interface BoardOperationsOptions {
  /**
   * A data change waits until the item has been unchanged this long, then applies only if it is
   * still at the caller's version. Browsers save typing after a short pause (400 ms), so text
   * someone is typing reaches the server first and the change fails as stale instead of
   * overwriting it.
   */
  quietMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const QUIET_MS = 2_000;
/** Quiet-period waits before a write goes ahead anyway, in case clocks disagree. */
const QUIET_ROUNDS = 3;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Short stable hash of the item's data; rect and z changes leave it alone. */
const versionOf = (item: BoardItem): string =>
  createHash('sha256').update(stableJson(item.data)).digest('hex').slice(0, 16);

const stableJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );

const refOf = (item: BoardItem): BoardItemRef => ({
  itemId: item.id,
  kind: item.kind,
  version: versionOf(item),
  rect: { x: item.x, y: item.y, width: item.width, height: item.height },
});

const parseWith = <T>(schema: z.ZodType<T>, value: unknown, what: string): T => {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new InvalidInputError(`${what}: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
};

/**
 * What agents (and later the CLI) do on a board, for every item kind alike through the kind
 * handlers. An agent works on its own project's board; items elsewhere are not found. Writes
 * publish the same events as the browser's, so open boards update live.
 */
export const makeBoardOperations = (
  { repos, tx, clock, events, fs, github, git, transcripts }: CoreDeps,
  options: BoardOperationsOptions = {},
) => {
  const quietMs = options.quietMs ?? QUIET_MS;
  const sleep = options.sleep ?? defaultSleep;

  const callerOf = async (r: Repositories, agentId: AgentId): Promise<Agent> => {
    const caller = await r.agents.findById(agentId);
    if (!caller) throw new NotFoundError('agent', agentId);
    return caller;
  };

  /** The item, if it is on the caller's board (and a card, when the scope says so). */
  const itemFor = async (
    r: Repositories,
    caller: Agent,
    itemId: ItemId,
    scope: ItemScope = {},
  ): Promise<BoardItem> => {
    const located = await r.items.findById(itemId);
    if (located?.projectId !== caller.projectId) throw new NotFoundError('item', itemId);
    if (scope.cardsOnly === true && located.item.taskId === null) {
      throw new NotFoundError('card', itemId);
    }
    return located.item;
  };

  /** The card's task is of the caller's project; a superseded card is of the same task. */
  const checkCard = async (r: Repositories, caller: Agent, card: CardFields): Promise<void> => {
    const [task, old] = await Promise.all([
      r.tasks.findById(card.taskId),
      card.supersedesId === undefined ? undefined : r.items.findById(card.supersedesId),
    ]);
    if (task?.projectId !== caller.projectId) throw new NotFoundError('task', card.taskId);
    if (card.supersedesId !== undefined && old?.item.taskId !== card.taskId) {
      throw new InvalidInputError(`Card ${card.supersedesId} is not a card of this task`);
    }
  };

  return {
    list: async (
      callerId: AgentId,
      filter: { kinds?: readonly ItemKind[] | undefined } = {},
    ): Promise<BoardListing> => {
      const caller = await callerOf(repos, callerId);
      const [project, items, agents] = await Promise.all([
        repos.projects.findById(caller.projectId),
        repos.items.listByProject(caller.projectId),
        repos.agents.listByProject(caller.projectId),
      ]);
      if (!project) throw new NotFoundError('project', caller.projectId);
      const view = { agents: new Map(agents.map((a) => [a.id, a])) };
      return {
        project: { id: project.id, path: project.path },
        items: items
          .filter((item) => filter.kinds?.includes(item.kind) ?? true)
          .map((item) => ({
            ...refOf(item),
            summary: kindHandler(item.kind).summary(item, view),
            ...(item.kind === 'agent' && item.data.agentId === callerId && { self: true as const }),
          })),
      };
    },

    /** The cards of the tasks given, of the caller's project, oldest first. */
    listCards: async (callerId: AgentId, taskIds: readonly TaskId[]): Promise<CardListing[]> => {
      const caller = await callerOf(repos, callerId);
      const [tasks, items] = await Promise.all([
        repos.tasks.findByIds(taskIds),
        repos.items.listByTasks(taskIds),
      ]);
      const own = new Set(tasks.filter((t) => t.projectId === caller.projectId).map((t) => t.id));
      const agents = await repos.agents.listByProject(caller.projectId);
      const view = { agents: new Map(agents.map((a) => [a.id, a])) };
      return items.flatMap((item) =>
        item.taskId !== null && own.has(item.taskId)
          ? [
              {
                ...refOf(item),
                taskId: item.taskId,
                summary: kindHandler(item.kind).summary(item, view),
                pinned: item.pinned,
                supersedesId: item.supersedesId,
              },
            ]
          : [],
      );
    },

    read: async (
      callerId: AgentId,
      itemId: ItemId,
      detail?: string,
      scope: ItemScope = {},
    ): Promise<BoardReadResult> => {
      const caller = await callerOf(repos, callerId);
      const item = await itemFor(repos, caller, itemId, scope);
      const handler = kindHandler(item.kind);
      if (detail !== undefined && !(detail in handler.readDetails)) {
        throw new InvalidInputError(`A ${item.kind} has no detail "${detail}"`);
      }
      const project = await repos.projects.findById(caller.projectId);
      if (!project) throw new NotFoundError('project', caller.projectId);
      const projectPath = project.path;
      return {
        ...refOf(item),
        content: await handler.read(item, detail, {
          repos,
          transcripts,
          fs,
          github,
          git,
          projectPath,
        }),
      };
    },

    create: async (callerId: AgentId, input: BoardCreateInput): Promise<BoardItemRef> => {
      const create = kindHandler(input.kind).create;
      if (!create) throw new InvalidInputError(`A ${input.kind} cannot be created here`);
      if (!isCanvasKind(input.kind) && input.card === undefined) {
        throw new InvalidInputError(`A ${input.kind} is a task's card; post it on a task`);
      }
      const data = parseWith(create.input, input.data, `${input.kind} data`);
      const { item, projectId } = await tx.run(async (r) => {
        const caller = await callerOf(r, callerId);
        const [project, board, items, settings] = await Promise.all([
          r.projects.findById(caller.projectId),
          r.boards.findByProject(caller.projectId),
          r.items.listByProject(caller.projectId),
          r.settings.get(),
        ]);
        if (!project || !board) throw new NotFoundError('project', caller.projectId);
        const card = input.card;
        if (card) await checkCard(r, caller, card);
        const anchor =
          input.near === undefined
            ? items.find((i) => i.kind === 'agent' && i.data.agentId === callerId)
            : await itemFor(r, caller, input.near);
        const size = create.defaultSize ?? defaultItemSize(input.kind, settings.windowSize);
        // A card has no place on the canvas.
        const [rect] = card
          ? [{ x: 0, y: 0, ...size }]
          : placeInRowRightOf(anchor ?? ORIGIN_ANCHOR, [size], items);
        if (!rect) throw new Error('placement returned no rect');
        const maxZ = items.reduce<number | null>((max, i) => Math.max(max ?? i.z, i.z), null);
        const built = create.build(data, {
          boardId: board.id,
          itemId: newItemId(),
          rect,
          z: nextZ(maxZ),
          now: clock.now(),
          projectPath: project.path,
          callerAgentId: callerId,
        });
        const created: BoardItem = card
          ? {
              ...built,
              taskId: card.taskId,
              pinned: card.pinned ?? false,
              sourceSessionId: callerId,
              supersedesId: card.supersedesId ?? null,
            }
          : built;
        await r.items.insert(created);
        return { item: created, projectId: caller.projectId };
      });
      for (const event of itemUpserted(item)) events.publish(projectId, event);
      return refOf(item);
    },

    /**
     * Moves or resizes the item and merges `data` into its data. A data change needs the version
     * it is based on; StaleVersionError when the item has changed since.
     */
    update: async (
      callerId: AgentId,
      itemId: ItemId,
      input: BoardUpdateInput,
      scope: ItemScope = {},
    ): Promise<BoardItemRef & { textLength?: number }> => {
      const changesData = input.data !== undefined && Object.keys(input.data).length > 0;
      const edits = input.edits;
      if (edits !== undefined) {
        if (changesData) throw new InvalidInputError('Give data or edits, not both');
        if (edits.length === 0 || edits.length > TEXT_EDITS_MAX) {
          throw new InvalidInputError(`Give 1 to ${String(TEXT_EDITS_MAX)} edits`);
        }
      }
      if (!changesData && edits === undefined && input.rect === undefined) {
        throw new InvalidInputError('Give data, edits or rect to change');
      }
      if (changesData && input.version === undefined) {
        throw new InvalidInputError('Changing data needs the version you last read');
      }
      for (let round = 0; ; round++) {
        const outcome = await tx.run(async (r) => {
          const caller = await callerOf(r, callerId);
          const item = await itemFor(r, caller, itemId, scope);
          let patchData: Record<string, unknown> | undefined;
          if (edits !== undefined) {
            const handler = kindHandler(item.kind);
            if (!handler.applyEdits) throw new InvalidInputError(`A ${item.kind} takes no edits`);
            const quietFor = Date.parse(clock.now()) - Date.parse(item.updatedAt);
            if (quietFor < quietMs && round < QUIET_ROUNDS) return { waitMs: quietMs - quietFor };
            // Edits merge with changes made since `version`, so a stale version is not an error.
            const applied = handler.applyEdits(item, edits);
            if (!applied.ok) {
              throw new InvalidInputError(
                `Not written. ${applied.message}. Current version: ${versionOf(item)}; use board_read for the text.`,
              );
            }
            patchData = applied.data;
          } else if (changesData) {
            const schema = kindHandler(item.kind).updateData;
            if (!schema) throw new InvalidInputError(`The data of a ${item.kind} cannot change`);
            patchData = parseWith(schema, input.data, `${item.kind} data`);
            if (input.version !== versionOf(item)) {
              throw new StaleVersionError(itemId, input.version ?? '');
            }
            const now = Date.parse(clock.now());
            const quietFor = now - Date.parse(item.updatedAt);
            if (quietFor < quietMs && round < QUIET_ROUNDS) return { waitMs: quietMs - quietFor };
          }
          const updated = applyItemPatch(
            item,
            { ...input.rect, ...(patchData && { data: patchData }) },
            clock.now(),
          );
          await r.items.update(updated);
          return { item: updated, projectId: caller.projectId };
        });
        if ('waitMs' in outcome) {
          await sleep(outcome.waitMs);
          continue;
        }
        for (const event of itemUpserted(outcome.item)) events.publish(outcome.projectId, event);
        return {
          ...refOf(outcome.item),
          ...(edits !== undefined &&
            outcome.item.kind === 'note' && { textLength: outcome.item.data.text.length }),
        };
      }
    },

    /** Returns false when the item was already gone. */
    delete: async (callerId: AgentId, itemId: ItemId, scope: ItemScope = {}): Promise<boolean> => {
      const deleted = await tx.run(async (r) => {
        const caller = await callerOf(r, callerId);
        const located = await r.items.findById(itemId);
        if (!located) return null;
        if (located.projectId !== caller.projectId) throw new NotFoundError('item', itemId);
        if (scope.cardsOnly === true && located.item.taskId === null) {
          throw new NotFoundError('card', itemId);
        }
        if (!kindHandler(located.item.kind).deletable) {
          throw new InvalidInputError(`A ${located.item.kind} cannot be deleted here`);
        }
        await r.items.delete(itemId);
        return located.projectId;
      });
      if (deleted === null) return false;
      events.publish(deleted, { type: 'board.item_deleted', itemId });
      return true;
    },
  };
};

export type BoardOperations = ReturnType<typeof makeBoardOperations>;
