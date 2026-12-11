import type { BoardId, ItemId } from '@modelboard/shared';
import type { Note } from '../core/note.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardGateway } from '../ports/boardGateway.ts';
import { GatewayError } from '../ports/errors.ts';
import { SaveQueue } from './saveQueue.ts';

interface Call {
  readonly method: 'createNote' | 'updateNote' | 'deleteNote';
  readonly args: unknown[];
  resolve(): void;
  reject(error: unknown): void;
}

/** Gateway whose every write stays pending until the test settles it. */
const fakeGateway = () => {
  const calls: Call[] = [];
  const record = <T>(method: Call['method'], args: unknown[], value: T) =>
    new Promise<T>((resolve, reject) => {
      calls.push({
        method,
        args,
        resolve: () => {
          resolve(value);
        },
        reject,
      });
    });
  const note = {} as Note;
  const gateway: BoardGateway = {
    getMeta: () => Promise.reject(new Error('unused')),
    listWorkspaces: () => Promise.resolve([]),
    openWorkspace: () => Promise.reject(new Error('unused')),
    getSnapshot: () => Promise.reject(new Error('unused')),
    createNote: (...args) => record('createNote', args, note),
    updateNote: (...args) => record('updateNote', args, note),
    deleteNote: (...args) => record('deleteNote', args, undefined),
  };
  return { gateway, calls };
};

const boardId = crypto.randomUUID() as BoardId;
const noteId = crypto.randomUUID() as ItemId;
const settle = () => vi.advanceTimersByTimeAsync(0);

describe('SaveQueue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds a PATCH until the POST settles and merges the waiting patches', async () => {
    const { gateway, calls } = fakeGateway();
    const queue = new SaveQueue({ gateway });

    queue.enqueue({ kind: 'createNote', noteId, boardId, input: { id: noteId, x: 0, y: 0 } });
    queue.enqueue({ kind: 'updateNote', noteId, patch: { text: 'h' } }, { debounceMs: 400 });
    queue.enqueue({ kind: 'updateNote', noteId, patch: { text: 'hi' } }, { debounceMs: 400 });
    queue.enqueue({ kind: 'updateNote', noteId, patch: { x: 50, y: 60 } });
    await vi.advanceTimersByTimeAsync(1000);

    expect(calls.map((c) => c.method)).toEqual(['createNote']);
    expect(queue.status).toMatchObject({ state: 'saving', pending: 2 });

    calls[0]?.resolve();
    await settle();
    expect(calls.map((c) => c.method)).toEqual(['createNote', 'updateNote']);
    expect(calls[1]?.args).toEqual([noteId, { text: 'hi', x: 50, y: 60 }]);

    calls[1]?.resolve();
    await settle();
    expect(queue.status).toEqual({ state: 'idle', pending: 0, lastError: null });
  });

  it('retries a retryable failure with backoff and reports a permanent one', async () => {
    const { gateway, calls } = fakeGateway();
    const failures: unknown[] = [];
    const queue = new SaveQueue({
      gateway,
      random: () => 1,
      baseRetryMs: 500,
      onPermanentFailure: (_op, error) => failures.push(error),
    });

    queue.enqueue({ kind: 'updateNote', noteId, patch: { text: 'a' } });
    calls[0]?.reject(new GatewayError('server down', true));
    await settle();
    expect(queue.status.state).toBe('retrying');
    expect(calls).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(499);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.args).toEqual([noteId, { text: 'a' }]);

    calls[1]?.reject(new GatewayError('note not found', false));
    await settle();
    expect(failures).toHaveLength(1);
    expect(queue.status).toEqual({ state: 'error', pending: 0, lastError: 'note not found' });
  });

  it('drops a never-sent note entirely when it is deleted', async () => {
    const { gateway, calls } = fakeGateway();
    const queue = new SaveQueue({ gateway });
    const other = crypto.randomUUID() as ItemId;

    queue.enqueue({ kind: 'updateNote', noteId: other, patch: { text: 'x' } }, { debounceMs: 400 });
    queue.enqueue({ kind: 'deleteNote', noteId: other });
    await settle();
    expect(calls.map((c) => c.method)).toEqual(['deleteNote']);

    const fresh = crypto.randomUUID() as ItemId;
    queue.enqueue(
      { kind: 'createNote', noteId: fresh, boardId, input: { id: fresh, x: 0, y: 0 } },
      { debounceMs: 400 },
    );
    queue.enqueue({ kind: 'deleteNote', noteId: fresh });
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(1);
  });
});
