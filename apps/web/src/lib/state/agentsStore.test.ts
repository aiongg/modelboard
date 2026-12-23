import type { RunChoice } from '../core/runChoice.ts';
import {
  MESSAGE_ATTACHMENTS_MAX,
  newAgentId,
  newItemId,
  newMessageId,
  newProjectId,
} from '@modelboard/shared';
import type { Agent, MessageAttachment, Timestamp } from '@modelboard/shared';
import { afterEach, expect, it, vi } from 'vitest';
import type { AgentGateway } from '../ports/agentGateway.ts';
import { GatewayError } from '../ports/errors.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import { AgentsStore, type StoredMessage } from './agentsStore.svelte.ts';

const memory = <T>(): KeyedStorage<T> => {
  const records = new Map<string, T>();
  return {
    loadAll: () => [...records],
    save: (key, value) => void records.set(key, value),
    remove: (key) => void records.delete(key),
  };
};

it('keeps drafts and unsent messages across a reload, and sends with the same id', async () => {
  const storage = {
    drafts: memory<string>(),
    draftAttachments: memory<readonly MessageAttachment[]>(),
    runChoices: memory<RunChoice>(),
    outbox: memory<StoredMessage>(),
    seen: memory<Timestamp>(),
  };
  const agentId = newAgentId();
  const sendMessage = vi.fn<AgentGateway['sendMessage']>(() => new Promise(() => undefined));
  const before = new AgentsStore({ sendMessage } as unknown as AgentGateway, storage);
  before.send(agentId, 'first');
  before.setDraft(agentId, 'half typed');

  sendMessage.mockResolvedValue(undefined);
  const after = new AgentsStore({ sendMessage } as unknown as AgentGateway, storage);
  expect(after.drafts.get(agentId)).toBe('half typed');
  await after.resume();

  expect(sendMessage.mock.calls[1]).toEqual(sendMessage.mock.calls[0]);
  expect(storage.outbox.loadAll()).toEqual([]);
});

it('keeps a model choice across a reload and sends it with the next message only', async () => {
  const storage = {
    drafts: memory<string>(),
    draftAttachments: memory<readonly MessageAttachment[]>(),
    runChoices: memory<RunChoice>(),
    outbox: memory<StoredMessage>(),
    seen: memory<Timestamp>(),
  };
  const agentId = newAgentId();
  const agent = {
    id: agentId,
    projectId: newProjectId(),
    model: 'opus',
    effort: 'high',
    updatedAt: '2026-01-01T00:00:00.000Z',
  } as unknown as Agent;
  const sendMessage = vi.fn<AgentGateway['sendMessage']>(() => Promise.resolve());
  const before = new AgentsStore({ sendMessage } as unknown as AgentGateway, storage);
  before.upsert(agent);
  before.chooseRun(agentId, { model: 'sonnet', effort: 'high' });

  const after = new AgentsStore({ sendMessage } as unknown as AgentGateway, storage);
  after.upsert(agent);
  expect(after.runChoices.get(agentId)).toEqual({ model: 'sonnet', effort: 'high' });
  after.send(agentId, 'on sonnet');
  after.send(agentId, 'next');
  await vi.waitFor(() => {
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });
  expect(sendMessage.mock.calls[0]?.[1]).toMatchObject({ model: 'sonnet', effort: 'high' });
  expect(sendMessage.mock.calls[1]?.[1]).not.toHaveProperty('model');
  expect(after.runChoices.has(agentId)).toBe(false);
  expect(storage.runChoices.loadAll()).toEqual([]);
});

it('leaves a message another write delivers to that write after a reload', async () => {
  const sendMessage = vi.fn<AgentGateway['sendMessage']>(() => Promise.resolve());
  const store = new AgentsStore({ sendMessage } as unknown as AgentGateway, {
    drafts: memory<string>(),
    draftAttachments: memory<readonly MessageAttachment[]>(),
    runChoices: memory<RunChoice>(),
    outbox: memory<StoredMessage>(),
    seen: memory<Timestamp>(),
  });
  store.showOutgoing(newAgentId(), {
    id: newMessageId(),
    text: 'first after the packet',
    createdAt: '2026-01-01T00:00:00.000Z' as Timestamp,
    attachments: [],
    state: 'sending',
  });
  await store.resume();
  expect(sendMessage).not.toHaveBeenCalled();
});

afterEach(() => vi.useRealTimers());

it.each(['host_unavailable', 'machine_unavailable'])(
  'retries loading the transcript on %s',
  async (code) => {
    vi.useFakeTimers();
    const agentId = newAgentId();
    const listEntries = vi
      .fn<AgentGateway['listEntries']>()
      .mockRejectedValueOnce(new GatewayError('down', true, { code }))
      .mockResolvedValue([]);
    const store = new AgentsStore({ listEntries } as unknown as AgentGateway, {
      drafts: memory<string>(),
      draftAttachments: memory<readonly MessageAttachment[]>(),
      runChoices: memory<RunChoice>(),
      outbox: memory<StoredMessage>(),
      seen: memory<Timestamp>(),
    });
    const load = store.ensureEntries(agentId);
    await vi.advanceTimersByTimeAsync(30_000);
    await load;
    expect(listEntries).toHaveBeenCalledTimes(2);
    expect(store.loaded.has(agentId)).toBe(true);
    expect(store.errors.has(agentId)).toBe(false);
  },
);

it('loads a chat whose load failed again when its project resyncs', async () => {
  const agentId = newAgentId();
  const projectId = newProjectId();
  const listEntries = vi
    .fn<AgentGateway['listEntries']>()
    .mockRejectedValueOnce(new GatewayError('mac is offline', true))
    .mockResolvedValue([]);
  const store = new AgentsStore({ listEntries } as unknown as AgentGateway, {
    drafts: memory<string>(),
    draftAttachments: memory<readonly MessageAttachment[]>(),
    runChoices: memory<RunChoice>(),
    outbox: memory<StoredMessage>(),
    seen: memory<Timestamp>(),
  });
  store.upsert({
    id: agentId,
    projectId,
    updatedAt: '2026-01-01T00:00:00.000Z',
  } as unknown as Agent);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await store.ensureEntries(agentId);
  expect(store.errors.has(agentId)).toBe(true);
  store.resync(projectId);
  await vi.waitFor(() => {
    expect(store.loaded.has(agentId)).toBe(true);
  });
  expect(store.errors.has(agentId)).toBe(false);
});

it('shows other load errors without retrying', async () => {
  const agentId = newAgentId();
  const listEntries = vi
    .fn<AgentGateway['listEntries']>()
    .mockRejectedValue(new GatewayError('boom', true));
  const store = new AgentsStore({ listEntries } as unknown as AgentGateway, {
    drafts: memory<string>(),
    draftAttachments: memory<readonly MessageAttachment[]>(),
    runChoices: memory<RunChoice>(),
    outbox: memory<StoredMessage>(),
    seen: memory<Timestamp>(),
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await store.ensureEntries(agentId);
  expect(listEntries).toHaveBeenCalledTimes(1);
  expect(store.errors.has(agentId)).toBe(true);
});

it('keeps attached items in the draft across a reload and sends them with the message', async () => {
  const storage = {
    drafts: memory<string>(),
    draftAttachments: memory<readonly MessageAttachment[]>(),
    runChoices: memory<RunChoice>(),
    outbox: memory<StoredMessage>(),
    seen: memory<Timestamp>(),
  };
  const agentId = newAgentId();
  const [note, other] = [newItemId(), newItemId()];
  const sendMessage = vi.fn<AgentGateway['sendMessage']>(() => new Promise(() => undefined));
  const before = new AgentsStore({ sendMessage } as unknown as AgentGateway, storage);
  expect(before.attachItem(agentId, note)).toBe(true);
  expect(before.attachItem(agentId, note)).toBe(false);
  expect(before.attachItem(agentId, other)).toBe(true);
  before.detachItem(agentId, other);

  const reloaded = new AgentsStore({ sendMessage } as unknown as AgentGateway, storage);
  expect(reloaded.draftAttachments.get(agentId)).toEqual([{ itemId: note }]);
  reloaded.send(agentId, '');
  expect(reloaded.draftAttachments.has(agentId)).toBe(false);
  expect(storage.draftAttachments.loadAll()).toEqual([]);

  // Unsent, the message keeps its attachments through another reload.
  sendMessage.mockResolvedValue(undefined);
  const again = new AgentsStore({ sendMessage } as unknown as AgentGateway, storage);
  await again.resume();
  expect(sendMessage.mock.calls[1]?.[1]).toMatchObject({
    text: '',
    attachments: [{ itemId: note }],
  });
  expect(sendMessage.mock.calls[1]).toEqual(sendMessage.mock.calls[0]);

  for (let i = 0; i < MESSAGE_ATTACHMENTS_MAX; i += 1) again.attachItem(agentId, newItemId());
  expect(again.attachItem(agentId, newItemId())).toBe(false);
  expect(again.draftAttachments.get(agentId)).toHaveLength(MESSAGE_ATTACHMENTS_MAX);
});

it('clears a failed load once the chat loads', async () => {
  const storage = {
    drafts: memory<string>(),
    draftAttachments: memory<readonly MessageAttachment[]>(),
    runChoices: memory<RunChoice>(),
    outbox: memory<StoredMessage>(),
    seen: memory<Timestamp>(),
  };
  const agentId = newAgentId();
  const listEntries = vi
    .fn<AgentGateway['listEntries']>()
    .mockRejectedValueOnce(new Error('timed out'))
    .mockResolvedValue([]);
  const store = new AgentsStore({ listEntries } as unknown as AgentGateway, storage);
  await store.ensureEntries(agentId);
  expect(store.errors.get(agentId)).toMatch(/Couldn't load the chat/);
  await store.ensureEntries(agentId);
  expect(store.errors.has(agentId)).toBe(false);
});

it('sends a message again after a reload when it failed for a passing reason', async () => {
  const storage = {
    drafts: memory<string>(),
    draftAttachments: memory<readonly MessageAttachment[]>(),
    runChoices: memory<RunChoice>(),
    outbox: memory<StoredMessage>(),
    seen: memory<Timestamp>(),
  };
  const sendMessage = vi
    .fn<AgentGateway['sendMessage']>()
    .mockRejectedValueOnce(new GatewayError('offline', true))
    .mockResolvedValue(undefined);
  const gateway = { sendMessage } as unknown as AgentGateway;
  new AgentsStore(gateway, storage).send(newAgentId(), 'first');
  await vi.waitFor(() => {
    expect(storage.outbox.loadAll()[0]?.[1].failed).toBe(true);
  });

  new AgentsStore(gateway, storage).retryUnsent(() => true);

  await vi.waitFor(() => {
    expect(storage.outbox.loadAll()).toEqual([]);
  });
});

it('applies streamed text once per frame and keeps no thinking text', async () => {
  vi.useFakeTimers();
  const agentId = newAgentId();
  const store = new AgentsStore({} as unknown as AgentGateway, {
    drafts: memory<string>(),
    draftAttachments: memory<readonly MessageAttachment[]>(),
    runChoices: memory<RunChoice>(),
    outbox: memory<StoredMessage>(),
    seen: memory<Timestamp>(),
  });
  const entryId = 'm:0' as never;
  store.applyDelta(agentId, { entryId, kind: 'thinking', text: 'hmm' });
  expect(store.deltas.get(agentId)).toEqual({ entryId, kind: 'thinking', text: '' });

  store.applyDelta(agentId, { entryId: 'm:1' as never, kind: 'text', text: 'Hel' });
  store.applyDelta(agentId, { entryId: 'm:1' as never, kind: 'text', text: 'lo' });
  expect(store.deltas.get(agentId)?.kind).toBe('thinking');
  await vi.advanceTimersByTimeAsync(20);
  expect(store.deltas.get(agentId)).toMatchObject({ kind: 'text', text: 'Hello' });
});

it('tells its owner of each message written to a chat', () => {
  const sendMessage = vi.fn<AgentGateway['sendMessage']>(() => Promise.resolve());
  const queued: string[] = [];
  const store = new AgentsStore(
    { sendMessage } as unknown as AgentGateway,
    {
      drafts: memory<string>(),
      draftAttachments: memory<readonly MessageAttachment[]>(),
      runChoices: memory<RunChoice>(),
      outbox: memory<StoredMessage>(),
      seen: memory<Timestamp>(),
    },
    (id) => queued.push(id),
  );
  const agentId = newAgentId();
  store.send(agentId, 'hello');
  expect(queued).toEqual([agentId]);
});

it.each(['live', 'missed while offline'])(
  'keeps a message sent to a full chat until it arrives in the chat that continues it (%s)',
  async (how) => {
    const storage = {
      drafts: memory<string>(),
      draftAttachments: memory<readonly MessageAttachment[]>(),
      runChoices: memory<RunChoice>(),
      outbox: memory<StoredMessage>(),
      seen: memory<Timestamp>(),
    };
    const chat = (fields: Partial<Agent>) =>
      ({
        id: newAgentId(),
        projectId: newProjectId(),
        taskId: null,
        parentAgentId: null,
        closedAt: null,
        freshStart: null,
        context: null,
        updatedAt: '2026-01-01T00:00:00.000Z',
        ...fields,
      }) as unknown as Agent;
    const old = chat({ context: { usedTokens: 600_000, maxTokens: 1_000_000 } });
    const next = chat({ parentAgentId: old.id });
    const sendMessage = vi.fn<AgentGateway['sendMessage']>(() => Promise.resolve());
    const listEntries = vi.fn<AgentGateway['listEntries']>(() => Promise.resolve([]));
    const gateway = { sendMessage, listEntries } as unknown as AgentGateway;

    const before = new AgentsStore(gateway, storage);
    before.upsert(old);
    before.send(old.id, 'go on');
    await vi.waitFor(() => {
      expect(before.outbox.get(old.id)?.[0]?.state).toBe('sent');
    });

    const store = new AgentsStore(gateway, storage);
    await store.resume();
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const [message] = store.outbox.get(old.id) ?? [];
    expect(message).toMatchObject({ text: 'go on', state: 'sent' });

    const entry = { id: message?.id, agentId: next.id, seq: 1, kind: 'user_message' } as never;
    if (how !== 'live') listEntries.mockResolvedValue([entry]);
    store.upsert(old);
    store.upsert(next);
    if (how === 'live') store.applyEntry(entry);
    await vi.waitFor(() => {
      expect(store.outbox.has(old.id)).toBe(false);
    });
    expect(storage.outbox.loadAll()).toEqual([]);
    expect(store.continuedIn.get(old.id)).toBe(next.id);
  },
);
