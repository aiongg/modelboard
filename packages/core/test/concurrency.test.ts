import { newAgentId, newItemId, newWorkspaceId } from '@modelboard/shared';
import type { AgentId, EntryId, Timestamp } from '@modelboard/shared';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { StaleVersionError } from '../src/index.ts';
import type { DatabaseDialect } from '../src/index.ts';
import { openTestDatabase, testDialects } from './database.ts';
import type { TestDatabase } from './database.ts';
import { testUseCases } from './use-cases.ts';
import type { TestUseCases } from './use-cases.ts';

// Each case starts several use-case calls at once. On PostgreSQL they run on separate pooled
// connections, so they interleave; on SQLite they run one after another.

const open: { database: TestDatabase; uc: TestUseCases }[] = [];

afterEach(async () => {
  for (const { database, uc } of open.splice(0)) {
    uc.cleanup();
    await database.close();
  }
});

const ROUNDS = 5;

const setup = async (dialect: DatabaseDialect) => {
  const database = await openTestDatabase(dialect);
  const uc = testUseCases(database);
  open.push({ database, uc });
  const { useCases } = uc;
  const { workspace } = await useCases.workspaces.openWorkspace({
    id: newWorkspaceId(),
    path: '~/proj',
  });
  const { board } = await useCases.workspaces.getBoardSnapshot(workspace.id);
  return { ...uc, database, workspace, board };
};

const at = (): Timestamp => new Date().toISOString() as Timestamp;

describe.each(testDialects)('concurrent writes on %s', (dialect) => {
  it('keep every field of concurrent item updates', async () => {
    const { useCases, board } = await setup(dialect);
    for (let round = 0; round < ROUNDS; round++) {
      const id = newItemId();
      await useCases.items.createItem(board.id, { id, kind: 'note', x: 0, y: 0 });
      await Promise.all([
        useCases.items.updateItem(id, { x: 11 }),
        useCases.items.updateItem(id, { y: 22 }),
        useCases.items.updateItem(id, { width: 333 }),
        useCases.items.updateItem(id, { data: { text: 'kept' } }),
      ]);
      expect((await useCases.items.updateItem(id, { height: 444 })).data).toMatchObject({
        text: 'kept',
      });
      const { items } = await useCases.workspaces.getBoardSnapshot(board.workspaceId);
      expect(items.find((i) => i.id === id)).toMatchObject({
        x: 11,
        y: 22,
        width: 333,
        height: 444,
      });
    }
  });

  it('let one of two writes based on the same version through', async () => {
    const { useCases, boardOps: ops, workspace } = await setup(dialect);
    const { agent } = await useCases.agents.createAgent(workspace.id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 0,
    });
    for (let round = 0; round < ROUNDS; round++) {
      const ref = await ops.create(agent.id, { kind: 'note', data: { text: 'start' } });
      const results = await Promise.allSettled(
        ['a', 'b', 'c'].map((text) =>
          ops.update(agent.id, ref.itemId, { data: { text }, version: ref.version }),
        ),
      );
      const written = results.filter((r) => r.status === 'fulfilled');
      expect(written).toHaveLength(1);
      for (const r of results) {
        if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(StaleVersionError);
      }
    }
  });

  it('keep every setting of concurrent settings patches', async () => {
    const { useCases } = await setup(dialect);
    for (let round = 0; round < ROUNDS; round++) {
      await Promise.all([
        useCases.settings.updateSettings({ coldAfterMinutes: 10 + round }),
        useCases.settings.updateSettings({ coldContextTokens: 100_000 + round }),
        useCases.settings.updateSettings({ autoHandoff: round % 2 === 0 }),
        useCases.settings.updateSettings({ windowSize: round % 2 === 0 ? 'small' : 'large' }),
      ]);
      expect(await useCases.settings.getSettings()).toMatchObject({
        coldAfterMinutes: 10 + round,
        coldContextTokens: 100_000 + round,
        autoHandoff: round % 2 === 0,
        windowSize: round % 2 === 0 ? 'small' : 'large',
      });
    }
  });

  it('keep tab indexes distinct when tabs move at once', async () => {
    const { useCases, home } = await setup(dialect);
    const ids = [];
    for (const name of ['a', 'b', 'c', 'd']) {
      mkdirSync(join(home, name));
      const { workspace } = await useCases.workspaces.openWorkspace({
        id: newWorkspaceId(),
        path: `~/${name}`,
      });
      ids.push(workspace.id);
    }
    for (let round = 0; round < ROUNDS; round++) {
      await Promise.all(
        ids.map((id, n) => useCases.workspaces.updateWorkspace(id, { tabIndex: (n + round) % 5 })),
      );
      const tabs = (await useCases.workspaces.listWorkspaces()).map((w) => w.tabIndex).sort();
      expect(tabs).toEqual([0, 1, 2, 3, 4]);
    }
  });

  it('keep every field of concurrent agent patches', async () => {
    const { useCases, workspace } = await setup(dialect);
    for (let round = 0; round < ROUNDS; round++) {
      const { agent } = await useCases.agents.createAgent(workspace.id, {
        agentId: newAgentId(),
        itemId: newItemId(),
        x: 0,
        y: 0,
      });
      await Promise.all([
        useCases.agents.updateAgent(agent.id, { title: 'Renamed' }),
        useCases.agents.updateAgent(agent.id, { model: 'opus' }),
        useCases.agents.updateAgent(agent.id, { effort: 'high' }),
      ]);
      expect(await useCases.agents.getAgent(agent.id)).toMatchObject({
        title: 'Renamed',
        model: 'opus',
        effort: 'high',
      });
    }
  });

  it('give a pickup to exactly one of several messages', async () => {
    const { useCases, workspace, deps } = await setup(dialect);
    const { agent: from } = await useCases.agents.createAgent(workspace.id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 0,
    });
    for (let round = 0; round < ROUNDS; round++) {
      const { agent } = await useCases.agents.pickUp(from.id, {
        agentId: newAgentId(),
        itemId: newItemId(),
        x: 0,
        y: 0,
      });
      const taken = await Promise.all([1, 2, 3, 4].map(() => useCases.agents.takePickup(agent.id)));
      const winners = taken.filter((t) => t !== null);
      expect(winners).toHaveLength(1);
      const stored = winners[0]?.stored;
      if (!stored) throw new Error('no pickup taken');
      await Promise.all([1, 2, 3].map(() => useCases.agents.restorePickup(agent.id, stored)));
      expect(await deps.repos.agents.findPendingPickup(agent.id)).toEqual(stored);
    }
  });

  it('number marks and sessions written at once', async () => {
    const { useCases, workspace, deps } = await setup(dialect);
    const { agent } = await useCases.agents.createAgent(workspace.id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 0,
    });
    const mark = (agentId: AgentId, n: number) => ({
      id: `m-${String(n)}` as EntryId,
      agentId,
      kind: 'notice' as const,
      sessionOrdinal: null,
      afterEntryId: null,
      claudeUuid: null,
      blockIndex: null,
      data: {},
      createdAt: at(),
    });
    const N = 8;
    const range = [...Array(N).keys()];
    const marks = await Promise.all(range.map((n) => deps.repos.marks.insert(mark(agent.id, n))));
    expect(marks.map((m) => m.seq).sort((a, b) => a - b)).toEqual(range.map((n) => n + 1));
    const inTx = await Promise.all(
      range.map((n) => deps.tx.run((r) => r.marks.insert(mark(agent.id, N + n)))),
    );
    expect(inTx.map((m) => m.seq).sort((a, b) => a - b)).toEqual(range.map((n) => N + n + 1));

    const sessions = await Promise.all(
      range.map((n) => deps.repos.sessions.upsert(agent.id, `s-${String(n)}`, at())),
    );
    expect(sessions.map((s) => s.ordinal).sort((a, b) => a - b)).toEqual(range.map((n) => n + 1));
    const again = await Promise.all(
      range.map(() => deps.repos.sessions.upsert(agent.id, 's-new', at())),
    );
    expect(new Set(again.map((s) => s.ordinal))).toEqual(new Set([N + 1]));
  });

  it('return the stored row to concurrent retries of a create', async () => {
    const { useCases, board, workspace, home } = await setup(dialect);
    for (let round = 0; round < ROUNDS; round++) {
      const id = newItemId();
      const items = await Promise.all(
        [1, 2, 3].map(() => useCases.items.createItem(board.id, { id, kind: 'note', x: 1, y: 2 })),
      );
      expect(items.filter((r) => r.created)).toHaveLength(1);
      expect(new Set(items.map((r) => r.item.createdAt)).size).toBe(1);

      const input = { agentId: newAgentId(), itemId: newItemId(), x: 0, y: 0 };
      const agents = await Promise.all(
        [1, 2, 3].map(() => useCases.agents.createAgent(workspace.id, input)),
      );
      expect(agents.filter((r) => r.created)).toHaveLength(1);
      expect(new Set(agents.map((r) => r.item.id))).toEqual(new Set([input.itemId]));

      mkdirSync(join(home, `w${String(round)}`));
      const wsInput = { id: newWorkspaceId(), path: `~/w${String(round)}` };
      const workspaces = await Promise.all(
        [1, 2, 3].map(() => useCases.workspaces.openWorkspace(wsInput)),
      );
      expect(workspaces.filter((r) => r.created)).toHaveLength(1);
      expect(new Set(workspaces.map((r) => r.workspace.id))).toEqual(new Set([wsInput.id]));
    }
  });
});
