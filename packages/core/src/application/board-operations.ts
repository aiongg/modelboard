import { createHash } from 'node:crypto';
import { newItemId } from '@modelboard/shared';
import type {
  Agent,
  AgentId,
  BoardItem,
  ItemId,
  ItemKind,
  Rect,
  WorkspaceId,
} from '@modelboard/shared';
import { z } from 'zod';
import { applyItemPatch, nextZ } from '../domain/board-item.ts';
import { InvalidInputError, NotFoundError, StaleVersionError } from '../domain/errors.ts';
import { planItemPlacement } from '../domain/placement.ts';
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
  workspace: { id: WorkspaceId; path: string };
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
 * handlers. An agent works on its own workspace's board; items elsewhere are not found. Writes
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

  /** The item, if it is on the caller's board. */
  const itemFor = async (r: Repositories, caller: Agent, itemId: ItemId): Promise<BoardItem> => {
    const located = await r.items.findById(itemId);
    if (located?.workspaceId !== caller.workspaceId) throw new NotFoundError('item', itemId);
    return located.item;
  };

  return {
    list: async (
      callerId: AgentId,
      filter: { kinds?: readonly ItemKind[] | undefined } = {},
    ): Promise<BoardListing> => {
      const caller = await callerOf(repos, callerId);
      const [workspace, items, agents] = await Promise.all([
        repos.workspaces.findById(caller.workspaceId),
        repos.items.listByWorkspace(caller.workspaceId),
        repos.agents.listByWorkspace(caller.workspaceId),
      ]);
      if (!workspace) throw new NotFoundError('workspace', caller.workspaceId);
      const view = { agents: new Map(agents.map((a) => [a.id, a])) };
      return {
        workspace: { id: workspace.id, path: workspace.path },
        items: items
          .filter((item) => filter.kinds?.includes(item.kind) ?? true)
          .map((item) => ({
            ...refOf(item),
            summary: kindHandler(item.kind).summary(item, view),
            ...(item.kind === 'agent' && item.data.agentId === callerId && { self: true as const }),
          })),
      };
    },

    read: async (callerId: AgentId, itemId: ItemId, detail?: string): Promise<BoardReadResult> => {
      const caller = await callerOf(repos, callerId);
      const item = await itemFor(repos, caller, itemId);
      const handler = kindHandler(item.kind);
      if (detail !== undefined && !(detail in handler.readDetails)) {
        throw new InvalidInputError(`A ${item.kind} has no detail "${detail}"`);
      }
      const workspace = await repos.workspaces.findById(caller.workspaceId);
      if (!workspace) throw new NotFoundError('workspace', caller.workspaceId);
      const workspacePath = workspace.path;
      return {
        ...refOf(item),
        content: await handler.read(item, detail, {
          repos,
          transcripts,
          fs,
          github,
          git,
          workspacePath,
        }),
      };
    },

    create: async (callerId: AgentId, input: BoardCreateInput): Promise<BoardItemRef> => {
      const create = kindHandler(input.kind).create;
      if (!create) throw new InvalidInputError(`A ${input.kind} cannot be created here`);
      const data = parseWith(create.input, input.data, `${input.kind} data`);
      const { item, resized, workspaceId } = await tx.run(async (r) => {
        const caller = await callerOf(r, callerId);
        const [workspace, board, items] = await Promise.all([
          r.workspaces.findById(caller.workspaceId),
          r.boards.findByWorkspace(caller.workspaceId),
          r.items.listByWorkspace(caller.workspaceId),
        ]);
        if (!workspace || !board) throw new NotFoundError('workspace', caller.workspaceId);
        const anchor =
          input.near === undefined
            ? items.find((i) => i.kind === 'agent' && i.data.agentId === callerId)
            : await itemFor(r, caller, input.near);
        const now = clock.now();
        const placement = planItemPlacement(items, anchor, 1, now);
        const [rect] = placement.rects;
        if (!rect) throw new Error('placement returned no rect');
        for (const moved of placement.resized) await r.items.update(moved);
        const maxZ = items.reduce<number | null>((max, i) => Math.max(max ?? i.z, i.z), null);
        const created = create.build(data, {
          boardId: board.id,
          itemId: newItemId(),
          rect,
          z: nextZ(maxZ),
          now,
          workspacePath: workspace.path,
          callerAgentId: callerId,
        });
        await r.items.insert(created);
        return { item: created, resized: placement.resized, workspaceId: caller.workspaceId };
      });
      for (const moved of resized)
        events.publish(workspaceId, { type: 'board.item_upserted', item: moved });
      events.publish(workspaceId, { type: 'board.item_upserted', item });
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
          const item = await itemFor(r, caller, itemId);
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
          return { item: updated, workspaceId: caller.workspaceId };
        });
        if ('waitMs' in outcome) {
          await sleep(outcome.waitMs);
          continue;
        }
        events.publish(outcome.workspaceId, { type: 'board.item_upserted', item: outcome.item });
        return {
          ...refOf(outcome.item),
          ...(edits !== undefined &&
            outcome.item.kind === 'note' && { textLength: outcome.item.data.text.length }),
        };
      }
    },

    /** Returns false when the item was already gone. */
    delete: async (callerId: AgentId, itemId: ItemId): Promise<boolean> => {
      const deleted = await tx.run(async (r) => {
        const caller = await callerOf(r, callerId);
        const located = await r.items.findById(itemId);
        if (!located) return null;
        if (located.workspaceId !== caller.workspaceId) throw new NotFoundError('item', itemId);
        if (!kindHandler(located.item.kind).deletable) {
          throw new InvalidInputError(`A ${located.item.kind} cannot be deleted here`);
        }
        await r.items.delete(itemId);
        return located.workspaceId;
      });
      if (deleted === null) return false;
      events.publish(deleted, { type: 'board.item_deleted', itemId });
      return true;
    },
  };
};

export type BoardOperations = ReturnType<typeof makeBoardOperations>;
