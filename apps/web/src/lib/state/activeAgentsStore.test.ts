import { newAgentId } from '@modelboard/shared';
import type { ActiveAgent, Timestamp } from '@modelboard/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { HandoffRequest } from '../core/activeAgents.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import { ActiveAgentsStore } from './activeAgentsStore.svelte.ts';

const agent = {
  id: newAgentId(),
  status: 'running',
  turnStartedAt: '2026-01-01T10:00:00.000Z',
  lastActivityAt: null,
  handoff: null,
} as unknown as ActiveAgent;

/** One browser's storage, and a page opened on it. */
const browser = () => {
  const saved = new Map<string, HandoffRequest>();
  const storage: KeyedStorage<HandoffRequest> = {
    loadAll: () => [...saved],
    save: (key, value) => void saved.set(key, value),
    remove: (key) => void saved.delete(key),
  };
  const send = vi.fn();
  const onNotSent = vi.fn();
  const page = () => {
    let show: (agents: readonly ActiveAgent[]) => void = () => undefined;
    const store = new ActiveAgentsStore({
      connect: (onSnapshot) => {
        show = onSnapshot;
        return { close: () => undefined };
      },
      storage,
      send,
      onNotSent,
    });
    store.resume();
    store.open();
    return {
      store,
      list: (...agents: ActiveAgent[]) => {
        show(agents);
      },
    };
  };
  return { send, onNotSent, page };
};

/** The page goes away with its timers. Clearing them also sets the fake clock back. */
const leavePage = () => {
  const now = Date.now();
  vi.clearAllTimers();
  vi.setSystemTime(now);
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it('sends a request once its five seconds are over, unless it is undone', () => {
  const { send, page } = browser();
  const { store } = page();
  store.ask(agent, 'MB-1');
  expect(store.undoable?.agentId).toBe(agent.id);
  store.undo(agent.id);
  vi.advanceTimersByTime(10_000);
  expect(send).not.toHaveBeenCalled();

  store.ask(agent, 'MB-1');
  vi.advanceTimersByTime(4_900);
  expect(send).not.toHaveBeenCalled();
  vi.advanceTimersByTime(200);
  expect(send).toHaveBeenCalledTimes(1);
  expect(store.undoable).toBeNull();
});

it('keeps a request over a reload: still undoable, sent once, and asked until the agent answers', () => {
  const { send, page } = browser();
  page().store.ask(agent, 'MB-1');
  leavePage();
  vi.advanceTimersByTime(3_000);
  const undone = page();
  expect(undone.store.undoable?.request.name).toBe('MB-1');
  undone.store.undo(agent.id);
  vi.advanceTimersByTime(5_000);
  expect(send).not.toHaveBeenCalled();

  undone.store.ask(agent, 'MB-1');
  leavePage();
  vi.advanceTimersByTime(8_000);
  page();
  expect(send).toHaveBeenCalledTimes(1);

  const later = page();
  later.list(agent);
  expect(send).toHaveBeenCalledTimes(1);
  expect(later.store.requests.has(agent.id)).toBe(true);
  const turnStartedAt = '2026-01-01T11:00:00.000Z' as Timestamp;
  later.list({
    ...agent,
    turnStartedAt,
    handoff: { turnStartedAt, afterActivityAt: null, manual: true },
  });
  expect(later.store.requests.has(agent.id)).toBe(false);
});

it('says so instead of sending a request found long after', () => {
  const { send, onNotSent, page } = browser();
  page().store.ask(agent, 'MB-1');
  leavePage();
  vi.advanceTimersByTime(60 * 60_000);
  const { store } = page();
  expect(send).not.toHaveBeenCalled();
  expect(onNotSent).toHaveBeenCalledWith(expect.objectContaining({ name: 'MB-1' }));
  expect(store.requests.size).toBe(0);
});
