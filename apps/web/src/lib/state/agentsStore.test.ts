import { newAgentId, type Timestamp } from '@modelboard/shared';
import { expect, it, vi } from 'vitest';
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
  const storage = {
    drafts: memory<string>(),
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
