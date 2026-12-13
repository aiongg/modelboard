import { expect, it } from 'vitest';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import { WriteQueue, type QueuedWrite } from './writeQueue.ts';

const memory = <T>(): KeyedStorage<T> => {
  const records = new Map<string, T>();
  return {
    loadAll: () => [...records],
    save: (key, value) => void records.set(key, value),
    remove: (key) => void records.delete(key),
  };
};

const options = (journal: KeyedStorage<QueuedWrite<string>>) => ({
  lane: (op: string) => op.split(':')[0] ?? '',
  send: () => new Promise<void>(() => undefined),
  journal,
});

it('drops queued ops that match, from the journal too', () => {
  const journal = memory<QueuedWrite<string>>();
  journal.save('1', { seq: 1, op: 'a:close' });
  journal.save('2', { seq: 2, op: 'b:close' });
  const queue = new WriteQueue<string>(options(journal));
  queue.drop((op) => op.startsWith('a:'));
  expect(queue.pending).toEqual(['b:close']);
  expect(journal.loadAll().map(([, w]) => w.op)).toEqual(['b:close']);
});

it('leaves an op that is being sent', () => {
  const queue = new WriteQueue<string>(options(memory()));
  queue.push('a:close');
  queue.drop(() => true);
  expect(queue.pending).toEqual(['a:close']);
});
