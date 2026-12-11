import {
  EMPTY_USAGE,
  newAgentId,
  newBoardId,
  newItemId,
  newWorkspaceId,
  type Agent,
  type AgentItem,
  type BoardSnapshotResponse,
  type MessageAttachment,
  type Timestamp,
} from '@modelboard/shared';
import { expect, it, vi } from 'vitest';
import type { AgentGateway } from '../ports/agentGateway.ts';
import type { BoardGateway } from '../ports/boardGateway.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import { SaveQueue, type SaveOp } from '../sync/saveQueue.ts';
import { AgentsStore, type StoredMessage } from './agentsStore.svelte.ts';
import { BoardStore } from './boardStore.svelte.ts';

const memory = <T>(): KeyedStorage<T> => {
  const records = new Map<string, T>();
  return {
    loadAll: () => [...records],
    save: (key, value) => void records.set(key, value),
    remove: (key) => void records.delete(key),
  };
};

it('shows a pickup still on its way after a reload, and sends it with the same ids', async () => {
  const at = '2026-01-01T00:00:00.000Z' as Timestamp;
  const workspaceId = newWorkspaceId();
  const old: Agent = {
    id: newAgentId(),
    workspaceId,
    title: 'Parser',
    model: 'opus',
    effort: 'high',
    account: null,
    parentAgentId: null,
    claudeSessionId: null,
    status: 'idle',
    turnStartedAt: null,
    lastActivityAt: at,
    usage: EMPTY_USAGE,
    context: { usedTokens: 200_000, maxTokens: 1_000_000 },
    handoff: null,
    createdAt: at,
    updatedAt: at,
  };
  const board = { id: newBoardId(), workspaceId, createdAt: at, updatedAt: at };
  const oldItem: AgentItem = {
    id: newItemId(),
    boardId: board.id,
    kind: 'agent',
    x: 0,
    y: 0,
    width: 400,
    height: 600,
    z: 1,
    createdAt: at,
    updatedAt: at,
    data: { agentId: old.id },
  };
  const snapshot: BoardSnapshotResponse = { board, items: [oldItem], agents: [old] };
  const pickUpAgent = vi.fn<BoardGateway['pickUpAgent']>(() => new Promise(() => undefined));
  const gateway = {
    getSnapshot: () => Promise.resolve(snapshot),
    pickUpAgent,
  } as unknown as BoardGateway;
  const storage = {
    drafts: memory<string>(),
    draftAttachments: memory<readonly MessageAttachment[]>(),
    outbox: memory<StoredMessage>(),
    seen: memory<Timestamp>(),
  };
  const journal = memory<SaveOp[]>();
  const page = () => {
    const agents = new AgentsStore({} as AgentGateway, storage);
    const queue = new SaveQueue({ gateway, journal });
    return {
      agents,
      board: new BoardStore(workspaceId, { gateway, queue, agents, windowSize: () => 'medium' }),
    };
  };

  const before = page();
  await before.board.load();
  before.agents.setDraft(old.id, 'carry on');
  const itemId = before.board.pickUp(old.id);
  expect(before.agents.drafts.get(old.id)).toBeUndefined();

  const after = page();
  await after.board.load();
  const item = itemId === null ? undefined : after.board.items.get(itemId);
  if (item?.kind !== 'agent') throw new Error('the pickup window is missing');
  expect(after.agents.get(item.data.agentId)).toMatchObject({
    title: 'Parser (cont.)',
    model: 'opus',
    parentAgentId: old.id,
  });
  expect(after.agents.outbox.get(item.data.agentId)).toMatchObject([
    { text: 'carry on', state: 'sending', pickedUpFrom: { itemId: oldItem.id, title: 'Parser' } },
  ]);
  expect(pickUpAgent).toHaveBeenCalledTimes(2);
  expect(pickUpAgent.mock.calls[1]).toEqual(pickUpAgent.mock.calls[0]);
});
