import { newAgentId } from '@modelboard/shared';
import { afterEach, expect, it, vi } from 'vitest';
import { GatewayError } from '../ports/errors.ts';
import type { AgentGateway } from '../ports/agentGateway.ts';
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
  const storage = { drafts: memory<string>(), outbox: memory<StoredMessage>() };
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

afterEach(() => vi.useRealTimers());

it('retries loading the transcript while the host is unavailable', async () => {
  vi.useFakeTimers();
  const agentId = newAgentId();
  const listEntries = vi
    .fn<AgentGateway['listEntries']>()
    .mockRejectedValueOnce(new GatewayError('down', true, { code: 'host_unavailable' }))
    .mockResolvedValue([]);
  const store = new AgentsStore({ listEntries } as unknown as AgentGateway, {
    drafts: memory<string>(),
    outbox: memory<StoredMessage>(),
  });
  const load = store.ensureEntries(agentId);
  await vi.advanceTimersByTimeAsync(30_000);
  await load;
  expect(listEntries).toHaveBeenCalledTimes(2);
  expect(store.loaded.has(agentId)).toBe(true);
  expect(store.errors.has(agentId)).toBe(false);
});

it('shows other load errors without retrying', async () => {
  const agentId = newAgentId();
  const listEntries = vi
    .fn<AgentGateway['listEntries']>()
    .mockRejectedValue(new GatewayError('boom', true));
  const store = new AgentsStore({ listEntries } as unknown as AgentGateway, {
    drafts: memory<string>(),
    outbox: memory<StoredMessage>(),
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await store.ensureEntries(agentId);
  expect(listEntries).toHaveBeenCalledTimes(1);
  expect(store.errors.has(agentId)).toBe(true);
});
