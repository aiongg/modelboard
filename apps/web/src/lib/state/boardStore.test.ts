import {
  cellContentRect,
  EMPTY_USAGE,
  newAgentId,
  newBoardId,
  newItemId,
  newMessageId,
  newWorkspaceId,
  presetSlots,
  type Agent,
  type AgentItem,
  type BoardId,
  type BoardItem,
  type BoardSnapshotResponse,
  type MessageAttachment,
  type NoteItem,
  type Rect,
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

const pickupFixture = () => {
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
    pendingPickup: null,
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
  const sendMessage = vi.fn<AgentGateway['sendMessage']>(() => Promise.resolve());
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
    const agents = new AgentsStore({ sendMessage } as unknown as AgentGateway, storage);
    const queue = new SaveQueue({ gateway, journal });
    return {
      agents,
      board: new BoardStore(workspaceId, { gateway, queue, agents, windowSize: () => 'medium' }),
    };
  };
  return { at, old, oldItem, pickUpAgent, sendMessage, journal, page };
};

it('opens a pickup in the slot split off the old window, which shrinks', async () => {
  const { oldItem, page } = pickupFixture();
  const { board } = page();
  await board.load();
  const full = cellContentRect({ col: 0, row: 0 });
  board.setRect(oldItem.id, full);
  board.commit(oldItem.id);
  const id = board.pickUp(oldItem.data.agentId);
  const added = id === null ? undefined : board.items.get(id);
  const shrunk = board.items.get(oldItem.id);
  if (!added || !shrunk) throw new Error('windows are missing');
  expect(shrunk.width).toBeLessThan(full.width);
  expect(shrunk.x + shrunk.width).toBeLessThanOrEqual(added.x);
  expect(added.x + added.width).toBeLessThanOrEqual(full.x + full.width);
  expect(added.height).toBe(full.height);
});

it('opens a pickup that sends nothing until the user continues, also across a reload', async () => {
  const { old, oldItem, pickUpAgent, sendMessage, page } = pickupFixture();
  const before = page();
  await before.board.load();
  before.agents.setDraft(old.id, 'carry on');
  const itemId = before.board.pickUp(old.id);
  expect(before.agents.drafts.get(old.id)).toBeUndefined();

  const after = page();
  await after.board.load();
  const item = itemId === null ? undefined : after.board.items.get(itemId);
  if (item?.kind !== 'agent') throw new Error('the pickup window is missing');
  const id = item.data.agentId;
  const agent = after.agents.get(id);
  expect(agent).toMatchObject({
    title: 'Parser (cont.)',
    model: 'opus',
    parentAgentId: old.id,
    pendingPickup: { agentId: old.id, itemId: oldItem.id, title: 'Parser' },
  });
  expect(after.agents.drafts.get(id)).toBe('carry on');
  expect(after.agents.outbox.get(id)).toBeUndefined();
  expect(pickUpAgent).toHaveBeenCalledTimes(2);
  expect(pickUpAgent.mock.calls[1]).toEqual(pickUpAgent.mock.calls[0]);
  expect(pickUpAgent.mock.calls[0]?.[1]).not.toHaveProperty('messageId');

  // Continue waits until the server has the new chat, then sends once, carrying the old chat.
  after.agents.send(id, 'carry on');
  await Promise.resolve();
  expect(sendMessage).not.toHaveBeenCalled();
  if (!agent) throw new Error('the new agent is missing');
  after.agents.upsert(agent);
  await vi.waitFor(() => {
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });
  expect(sendMessage.mock.calls[0]?.[1]).toMatchObject({ text: 'carry on', continuePickup: true });
  expect(after.agents.outbox.get(id)).toMatchObject([
    { pickedUpFrom: { itemId: oldItem.id, title: 'Parser' } },
  ]);
});

it('shows the message of a pickup an earlier release saved, and sends it with the same ids', async () => {
  const { at, old, oldItem, pickUpAgent, journal, page } = pickupFixture();
  const agentId = newAgentId();
  const itemId = newItemId();
  // An earlier release saved the agent without `pendingPickup`.
  const savedAgent: Partial<Agent> = { ...old, id: agentId, title: 'Parser (cont.)' };
  delete savedAgent.pendingPickup;
  const input = {
    agentId,
    itemId,
    x: 500,
    y: 0,
    messageId: newMessageId(),
    text: 'carry on',
    attachments: [],
  };
  journal.save(itemId, [
    {
      kind: 'pickUpAgent',
      itemId,
      workspaceId: old.workspaceId,
      fromAgentId: old.id,
      input,
      agent: { ...savedAgent, parentAgentId: old.id, createdAt: at } as Agent,
      pickedUpFrom: { itemId: oldItem.id, title: 'Parser' },
    },
  ]);
  const { agents, board } = page();
  await board.load();
  expect(board.items.get(itemId)).toMatchObject({ kind: 'agent', x: 500 });
  expect(agents.get(agentId)?.pendingPickup).toBeNull();
  expect(agents.outbox.get(agentId)).toMatchObject([
    { text: 'carry on', state: 'sending', pickedUpFrom: { itemId: oldItem.id, title: 'Parser' } },
  ]);
  expect(pickUpAgent).toHaveBeenCalledWith(old.id, input);
});

it('is live only after a snapshot fetched since its stream last opened', async () => {
  const workspaceId = newWorkspaceId();
  const at = '2026-01-01T00:00:00.000Z' as Timestamp;
  const snapshot: BoardSnapshotResponse = {
    board: { id: newBoardId(), workspaceId, createdAt: at, updatedAt: at },
    items: [],
    agents: [],
  };
  const pending: (() => void)[] = [];
  const gateway = {
    getSnapshot: () =>
      new Promise<BoardSnapshotResponse>((resolve) => {
        pending.push(() => {
          resolve(snapshot);
        });
      }),
  } as unknown as BoardGateway;
  const agents = new AgentsStore({} as AgentGateway, {
    drafts: memory<string>(),
    draftAttachments: memory<readonly MessageAttachment[]>(),
    outbox: memory<StoredMessage>(),
    seen: memory<Timestamp>(),
  });
  const queue = new SaveQueue({ gateway, journal: memory<SaveOp[]>() });
  const board = new BoardStore(workspaceId, { gateway, queue, agents, windowSize: () => 'medium' });
  const settle = async () => {
    pending.shift()?.();
    await new Promise((r) => setTimeout(r, 0));
  };

  // Cached from an earlier visit: loaded, but not live.
  void board.load();
  await settle();
  expect(board.board).not.toBeNull();
  expect(board.live).toBe(false);

  board.streamOpened();
  expect(board.live).toBe(false);
  await settle();
  expect(board.live).toBe(true);

  board.streamClosed();
  expect(board.live).toBe(false);
  // A fetch that started before the stream opened again does not count.
  void board.load();
  board.streamOpened();
  await settle();
  expect(board.live).toBe(false);
  await settle();
  expect(board.live).toBe(true);
});

const at = '2026-01-01T00:00:00.000Z' as Timestamp;

/** A board with `items` on the server, whose writes wait until the test settles them. */
const undoFixture = (items: (boardId: BoardId) => BoardItem[], agents: Agent[] = []) => {
  const workspaceId = agents[0]?.workspaceId ?? newWorkspaceId();
  const board = { id: newBoardId(), workspaceId, createdAt: at, updatedAt: at };
  const snapshot: BoardSnapshotResponse = { board, items: items(board.id), agents };
  const calls: { name: string; args: unknown[]; settled: boolean; settle: () => void }[] = [];
  const write =
    (name: string) =>
    (...args: unknown[]) =>
      new Promise<void>((resolve) => {
        calls.push({ name, args, settled: false, settle: resolve });
      });
  const gateway = {
    getSnapshot: () => Promise.resolve(snapshot),
    createItem: write('createItem'),
    updateItem: write('updateItem'),
    deleteItem: write('deleteItem'),
    openAgentWindow: write('openAgentWindow'),
  } as unknown as BoardGateway;
  const storage = {
    drafts: memory<string>(),
    draftAttachments: memory<readonly MessageAttachment[]>(),
    outbox: memory<StoredMessage>(),
    seen: memory<Timestamp>(),
  };
  const journal = memory<SaveOp[]>();
  const page = async () => {
    const agentsStore = new AgentsStore({} as AgentGateway, storage);
    const queue = new SaveQueue({ gateway, journal });
    const store = new BoardStore(workspaceId, {
      gateway,
      queue,
      agents: agentsStore,
      windowSize: () => 'medium',
    });
    await store.load();
    return store;
  };
  /** Settles the oldest unsettled write and lets the queue send the next one. */
  const settle = async () => {
    const call = calls.find((c) => !c.settled);
    if (!call) throw new Error('no write to settle');
    call.settled = true;
    call.settle();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { board, calls, page, settle };
};

const noteOn = (boardId: BoardId): NoteItem => ({
  id: newItemId(),
  boardId,
  kind: 'note',
  x: 0,
  y: 0,
  width: 192,
  height: 192,
  z: 1,
  createdAt: at,
  updatedAt: at,
  data: { text: 'saved', color: 'pink' },
});

it('undoes a drag as one step, and a raise not at all', async () => {
  let note: NoteItem | undefined;
  const { calls, page } = undoFixture((boardId) => [(note = noteOn(boardId))]);
  const board = await page();
  if (!note) throw new Error('no note');
  const { id } = note;

  board.bringToFront(id);
  board.commit(id);
  expect(board.canUndo).toBe(false);

  board.setRect(id, { x: 24, y: 0, width: 192, height: 192 });
  board.setRect(id, { x: 48, y: 24, width: 192, height: 192 });
  board.commit(id);
  expect(board.undoTop).toMatchObject({ kind: 'move' });

  board.undo();
  expect(board.items.get(id)).toMatchObject({ x: 0, y: 0, width: 192, height: 192 });
  expect(board.canUndo).toBe(false);
  expect(calls.map((c) => c.name)).toEqual(['updateItem']);
});

it('closing a window in a slot grows its neighbour over the slot, and Undo restores both', async () => {
  const [left, right] = presetSlots('halves', { col: 0, row: 0 }) as [Rect, Rect];
  let a: NoteItem | undefined;
  let b: NoteItem | undefined;
  const { page } = undoFixture((boardId) => [
    (a = { ...noteOn(boardId), ...left }),
    (b = { ...noteOn(boardId), ...right }),
  ]);
  const board = await page();
  if (!a || !b) throw new Error('no notes');

  board.deleteItem(a.id, { fill: true });
  expect(board.items.get(b.id)).toMatchObject(cellContentRect({ col: 0, row: 0 }));
  board.undo();
  expect(board.items.get(b.id)).toMatchObject(right);
  expect(board.items.get(a.id)).toMatchObject(left);
  expect(board.canUndo).toBe(false);
});

it('brings a deleted note back with its unsaved text, created after the delete, also after a reload', async () => {
  let note: NoteItem | undefined;
  const {
    board: shown,
    calls,
    page,
    settle,
  } = undoFixture((boardId) => [(note = noteOn(boardId))]);
  const board = await page();
  if (!note) throw new Error('no note');
  const { id } = note;

  board.editNoteText(id, 'typed, not yet saved');
  board.deleteItem(id);
  expect(board.undoTop).toMatchObject({ kind: 'close', itemKind: 'note' });
  board.undo();
  expect(board.items.get(id)).toMatchObject({ x: 0, y: 0, data: { text: 'typed, not yet saved' } });
  // The delete is in flight: the create waits behind it, here and on the next page.
  expect(calls.map((c) => c.name)).toEqual(['deleteItem']);

  const reloaded = await page();
  expect(calls.map((c) => c.name)).toEqual(['deleteItem', 'deleteItem']);
  await settle();
  await settle();
  const creates = calls.filter((c) => c.name === 'createItem');
  expect(creates).toHaveLength(2);
  for (const create of creates) {
    expect(create.args).toEqual([
      shown.id,
      expect.objectContaining({
        id,
        kind: 'note',
        x: 0,
        y: 0,
        width: 192,
        height: 192,
        data: { text: 'typed, not yet saved', color: 'pink' },
      }),
    ]);
  }
  expect(reloaded.canUndo).toBe(false);
});

it('reopens a closed chat in its old window once the close is through', async () => {
  const workspaceId = newWorkspaceId();
  const agent: Agent = {
    id: newAgentId(),
    workspaceId,
    title: 'Parser',
    model: 'opus',
    effort: 'high',
    account: null,
    parentAgentId: null,
    claudeSessionId: null,
    status: 'running',
    turnStartedAt: at,
    lastActivityAt: at,
    usage: EMPTY_USAGE,
    context: null,
    handoff: null,
    pendingPickup: null,
    createdAt: at,
    updatedAt: at,
  };
  let window: AgentItem | undefined;
  const { calls, page, settle } = undoFixture(
    (boardId) => [
      (window = {
        id: newItemId(),
        boardId,
        kind: 'agent',
        x: 96,
        y: 48,
        width: 480,
        height: 600,
        z: 1,
        createdAt: at,
        updatedAt: at,
        data: { agentId: agent.id },
      }),
    ],
    [agent],
  );
  const board = await page();
  if (!window) throw new Error('no window');
  const { id } = window;

  board.deleteItem(id);
  expect(board.chats[0]?.closed).toBe(true);
  board.undo();
  expect(board.items.get(id)).toMatchObject({
    kind: 'agent',
    x: 96,
    y: 48,
    data: { agentId: agent.id },
  });
  expect(board.chats[0]?.closed).toBe(false);
  expect(calls.map((c) => c.name)).toEqual(['deleteItem']);

  await settle();
  expect(calls.map((c) => c.name)).toEqual(['deleteItem', 'openAgentWindow']);
  expect(calls[1]?.args).toEqual([agent.id, { itemId: id, x: 96, y: 48, width: 480, height: 600 }]);
});
