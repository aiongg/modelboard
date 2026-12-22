import type { RunChoice } from '../core/runChoice.ts';
import {
  EMPTY_USAGE,
  newAgentId,
  newBoardId,
  newItemId,
  newMessageId,
  newProjectId,
  newRewindId,
  type Agent,
  type AgentEntry,
  type EntryId,
  type BoardSnapshotResponse,
  type MessageAttachment,
  type RewindId,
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
  const projectId = newProjectId();
  const old: Agent = {
    id: newAgentId(),
    projectId,
    taskId: null,
    role: null,
    title: 'Parser',
    model: 'opus',
    effort: 'high',
    account: null,
    parentAgentId: null,
    claudeSessionId: null,
    status: 'idle',
    turnStartedAt: null,
    backgroundJobs: 0,
    backgroundTasks: [],
    waitingPrompts: 0,
    lastActivityAt: at,
    usage: EMPTY_USAGE,
    context: { usedTokens: 200_000, maxTokens: 1_000_000 },
    handoff: null,
    pendingPickup: null,
    forkedFrom: null,
    rewinds: [],
    freshStart: null,
    closedAt: null,
    createdAt: at,
    updatedAt: at,
  };
  const board = { id: newBoardId(), projectId, createdAt: at, updatedAt: at };
  const snapshot: BoardSnapshotResponse = { board, items: [], agents: [old] };
  const pickUpAgent = vi.fn<BoardGateway['pickUpAgent']>(() => new Promise(() => undefined));
  const createAgent = vi.fn<BoardGateway['createAgent']>(() => new Promise(() => undefined));
  let finishFork = (): void => undefined;
  const forkAgent = vi.fn<BoardGateway['forkAgent']>(
    () =>
      new Promise((resolve) => {
        finishFork = () => {
          resolve({} as Awaited<ReturnType<BoardGateway['forkAgent']>>);
        };
      }),
  );
  const rewindAgent = vi.fn<BoardGateway['rewindAgent']>(() => new Promise(() => undefined));
  const sendMessage = vi.fn<AgentGateway['sendMessage']>(() => Promise.resolve());
  const listEntries = vi.fn<AgentGateway['listEntries']>(() => Promise.resolve([]));
  const gateway = {
    getSnapshot: () => Promise.resolve(snapshot),
    pickUpAgent,
    createAgent,
    forkAgent,
    rewindAgent,
  } as unknown as BoardGateway;
  const storage = {
    drafts: memory<string>(),
    draftAttachments: memory<readonly MessageAttachment[]>(),
    runChoices: memory<RunChoice>(),
    outbox: memory<StoredMessage>(),
    seen: memory<Timestamp>(),
  };
  const journal = memory<SaveOp[]>();
  const page = () => {
    const agents = new AgentsStore(
      { sendMessage, listEntries } as unknown as AgentGateway,
      storage,
    );
    const queue = new SaveQueue({
      gateway,
      journal,
      onSaved: (op) => {
        if (op.kind === 'forkAgent') agents.forkSaved(op.agent.id);
      },
    });
    return {
      agents,
      board: new BoardStore(projectId, { gateway, queue, agents, windowSize: () => 'medium' }),
    };
  };
  return {
    at,
    old,
    pickUpAgent,
    createAgent,
    forkAgent,
    finishFork: () => {
      finishFork();
    },
    rewindAgent,
    sendMessage,
    listEntries,
    journal,
    page,
  };
};

it('opens a pickup that sends nothing until the user continues, also across a reload', async () => {
  const { old, pickUpAgent, sendMessage, page } = pickupFixture();
  const before = page();
  await before.board.load();
  before.agents.setDraft(old.id, 'carry on');
  const id = before.board.pickUp(old.id);
  if (id === null) throw new Error('no pickup');
  expect(before.agents.drafts.get(old.id)).toBeUndefined();
  expect(before.board.items.size).toBe(0);

  const after = page();
  await after.board.load();
  const agent = after.agents.get(id);
  expect(agent).toMatchObject({
    title: 'Parser (cont.)',
    model: 'opus',
    parentAgentId: old.id,
    pendingPickup: { agentId: old.id, itemId: null, title: 'Parser' },
  });
  expect(after.agents.drafts.get(id)).toBe('carry on');
  expect(after.agents.outbox.get(id)).toBeUndefined();
  expect(pickUpAgent).toHaveBeenCalledTimes(2);
  expect(pickUpAgent.mock.calls[1]).toEqual(pickUpAgent.mock.calls[0]);
  expect(pickUpAgent.mock.calls[0]?.[1]).toEqual({ agentId: id });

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
    { pickedUpFrom: { itemId: null, title: 'Parser' } },
  ]);
});

it('forks a chat before a message, sending nothing to it until the fork is in place', async () => {
  const { at, old, forkAgent, finishFork, sendMessage, listEntries, page } = pickupFixture();
  const { agents, board } = page();
  await board.load();
  const itemId = newItemId();
  const entry: AgentEntry = {
    id: 'u-1' as EntryId,
    agentId: old.id,
    seq: 1,
    createdAt: at,
    kind: 'user_message',
    text: 'Try the other parser\n[image]',
    source: 'user',
    attachments: [{ itemId, item: { kind: 'note', title: 'Plan', content: 'Plan' } }],
    pickup: null,
    handoff: false,
    manualHandoff: false,
    midTurn: false,
  };
  agents.applyEntry(entry);

  const id = board.fork(old.id, entry.id);
  if (id === null) throw new Error('no fork');
  const agent = agents.get(id);
  expect(agent).toMatchObject({
    title: 'Parser (fork)',
    parentAgentId: old.id,
    forkedFrom: { agentId: old.id, entryId: entry.id, title: 'Parser', at },
    pendingPickup: { agentId: old.id, fork: true },
  });
  expect(agents.drafts.get(id)).toBe('Try the other parser');
  expect(agents.draftAttachments.get(id)).toEqual([{ itemId }]);
  expect(forkAgent).toHaveBeenCalledTimes(1);
  expect(forkAgent).toHaveBeenCalledWith(old.id, { agentId: id, entryId: entry.id });

  // The server has the agent before its transcript: the message still waits.
  agents.send(id, 'Try the other parser');
  if (!agent) throw new Error('the fork is missing');
  agents.upsert(agent);
  await Promise.resolve();
  expect(sendMessage).not.toHaveBeenCalled();
  finishFork();
  await vi.waitFor(() => {
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });
  expect(sendMessage.mock.calls[0]?.[1]).not.toHaveProperty('continuePickup');
  expect(listEntries).toHaveBeenCalledWith(id, 0);
});

it('rewinds a chat to a message here at once, and on another page when the agent comes back', async () => {
  const { at, old, rewindAgent, listEntries, page } = pickupFixture();
  const itemId = newItemId();
  const message = (id: string, seq: number, text: string): AgentEntry => ({
    id: id as EntryId,
    agentId: old.id,
    seq,
    createdAt: at,
    kind: 'user_message',
    text,
    source: 'user',
    attachments:
      id === 'u-2' ? [{ itemId, item: { kind: 'note', title: 'Plan', content: '' } }] : [],
    pickup: null,
    handoff: false,
    manualHandoff: false,
    midTurn: false,
  });
  let served = [
    message('u-1', 5, 'Read the parser'),
    message('u-2', 10, 'Try the other parser'),
    message('u-3', 20, 'Faster'),
  ];
  listEntries.mockImplementation((_id, after = 0) =>
    Promise.resolve(served.filter((e) => e.seq > after)),
  );
  const other = page();
  await other.board.load();
  await other.agents.ensureEntries(old.id);

  const here = page();
  await here.board.load();
  await here.agents.ensureEntries(old.id);
  here.agents.setDraft(old.id, 'and add tests');
  expect(here.board.rewind(old.id, 'u-2' as EntryId)).toBe(true);
  expect(here.agents.entries.get(old.id)?.map((e) => e.id)).toEqual(['u-1']);
  expect(here.agents.drafts.get(old.id)).toBe('Try the other parser\n\nand add tests');
  expect(here.agents.draftAttachments.get(old.id)).toEqual([{ itemId }]);
  expect(rewindAgent).toHaveBeenCalledTimes(1);
  const input = rewindAgent.mock.calls[0]?.[1];
  expect(rewindAgent).toHaveBeenCalledWith(old.id, { rewindId: input?.rewindId, entryId: 'u-2' });

  // The server cut the conversation and sends the agent with the rewind to every page.
  served = served.slice(0, 1);
  const rewind = {
    id: input?.rewindId ?? newRewindId(),
    entryId: 'u-2' as EntryId,
    fromSeq: 10,
    untilOrdinal: 1,
    copiedBytes: 0,
    at,
  };
  const later = '2026-01-01T00:01:00.000Z' as Timestamp;
  other.agents.upsert({ ...old, rewinds: [rewind], updatedAt: later });
  expect(other.agents.entries.get(old.id)?.map((e) => e.id)).toEqual(['u-1']);
  await vi.waitFor(() => {
    expect(listEntries).toHaveBeenCalledWith(old.id, 9);
  });
  expect(other.agents.entries.get(old.id)?.map((e) => e.id)).toEqual(['u-1']);
});

it('rewinding to a message drops the message that went in on its prompt line before it', async () => {
  const { at, old, rewindAgent, listEntries, page } = pickupFixture();
  const message = (id: string, seq: number, text: string): AgentEntry => ({
    id: id as EntryId,
    agentId: old.id,
    seq,
    createdAt: at,
    kind: 'user_message',
    text,
    source: 'user',
    attachments: [],
    pickup: null,
    handoff: false,
    manualHandoff: false,
    midTurn: true,
  });
  // Both waited for a step of a stopped turn, which ran them as one prompt line.
  let served = [
    message('u-1', 5, 'Post the mockup'),
    message('u-2', 9, 'Why a subagent?'),
    message('u-3', 10, 'Just post it'),
  ];
  listEntries.mockImplementation((_id, after = 0) =>
    Promise.resolve(served.filter((e) => e.seq > after)),
  );
  const later = '2026-01-01T00:01:00.000Z' as Timestamp;
  const cut = (rewindId: RewindId) => ({
    id: rewindId,
    entryId: 'u-3' as EntryId,
    fromSeq: 9,
    untilOrdinal: 1,
    copiedBytes: 0,
    at,
  });

  // The write is saved before the agent with the rewind arrives.
  const first = page();
  await first.board.load();
  await first.agents.ensureEntries(old.id);
  expect(first.board.rewind(old.id, 'u-3' as EntryId)).toBe(true);
  const firstId = rewindAgent.mock.calls[0]?.[1].rewindId ?? newRewindId();
  served = served.slice(0, 1);
  first.agents.rewindSaved(old.id, firstId, 10);
  await vi.waitFor(() => {
    expect(listEntries).toHaveBeenCalledWith(old.id, 9);
  });
  first.agents.upsert({ ...old, rewinds: [cut(firstId)], updatedAt: later });
  await vi.waitFor(() => {
    expect(first.agents.entries.get(old.id)?.map((e) => e.id)).toEqual(['u-1']);
  });

  // The agent with the rewind arrives before the write is saved.
  served = [
    message('u-1', 5, 'Post the mockup'),
    message('u-2', 9, 'Why a subagent?'),
    message('u-3', 10, 'Just post it'),
  ];
  const second = page();
  await second.board.load();
  await second.agents.ensureEntries(old.id);
  expect(second.board.rewind(old.id, 'u-3' as EntryId)).toBe(true);
  const secondId = rewindAgent.mock.calls[1]?.[1].rewindId ?? newRewindId();
  served = served.slice(0, 1);
  second.agents.upsert({ ...old, rewinds: [cut(secondId)], updatedAt: later });
  expect(second.agents.entries.get(old.id)?.map((e) => e.id)).toEqual(['u-1']);
  second.agents.rewindSaved(old.id, secondId, 10);
  await vi.waitFor(() => {
    expect(listEntries).toHaveBeenLastCalledWith(old.id, 8);
  });
  expect(second.agents.entries.get(old.id)?.map((e) => e.id)).toEqual(['u-1']);
});

it('starts a chat without a board item', async () => {
  const { old, createAgent, page } = pickupFixture();
  const { agents, board } = page();
  await board.load();
  const id = board.createChat({
    defaultModel: 'sonnet',
    defaultEffort: 'low',
    defaultAccount: null,
  });
  expect(agents.get(id)).toMatchObject({ projectId: old.projectId, taskId: null, model: 'sonnet' });
  expect(board.items.size).toBe(0);
  expect(createAgent).toHaveBeenCalledWith(old.projectId, {
    agentId: id,
    model: 'sonnet',
    effort: 'low',
  });
});

it('shows the message of a pickup an earlier release saved, and sends it with the same ids', async () => {
  const { at, old, pickUpAgent, journal, page } = pickupFixture();
  const agentId = newAgentId();
  const itemId = newItemId();
  const oldItemId = newItemId();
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
      projectId: old.projectId,
      fromAgentId: old.id,
      input,
      agent: { ...savedAgent, parentAgentId: old.id, createdAt: at } as Agent,
      pickedUpFrom: { itemId: oldItemId, title: 'Parser' },
    } as SaveOp,
  ]);
  const { agents, board } = page();
  await board.load();
  expect(board.items.size).toBe(0);
  expect(agents.get(agentId)?.pendingPickup).toBeNull();
  expect(agents.outbox.get(agentId)).toMatchObject([
    { text: 'carry on', state: 'sending', pickedUpFrom: { itemId: oldItemId, title: 'Parser' } },
  ]);
  expect(pickUpAgent).toHaveBeenCalledWith(old.id, input);
});

it('is live only after a snapshot fetched since its stream last opened', async () => {
  const projectId = newProjectId();
  const at = '2026-01-01T00:00:00.000Z' as Timestamp;
  const snapshot: BoardSnapshotResponse = {
    board: { id: newBoardId(), projectId, createdAt: at, updatedAt: at },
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
    runChoices: memory<RunChoice>(),
    outbox: memory<StoredMessage>(),
    seen: memory<Timestamp>(),
  });
  const queue = new SaveQueue({ gateway, journal: memory<SaveOp[]>() });
  const board = new BoardStore(projectId, { gateway, queue, agents, windowSize: () => 'medium' });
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
