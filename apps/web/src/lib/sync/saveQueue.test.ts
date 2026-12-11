import type {
  Agent,
  AgentId,
  BoardId,
  BoardItem,
  ItemId,
  MessageId,
  PickUpAgentResponse,
  WorkspaceId,
} from '@modelboard/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardGateway } from '../ports/boardGateway.ts';
import { GatewayError } from '../ports/errors.ts';
import { coalesce, SaveQueue, type SaveOp } from './saveQueue.ts';

interface Call {
  readonly method: 'createItem' | 'pickUpAgent' | 'updateItem' | 'deleteItem';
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
  const item = {} as BoardItem;
  const gateway: BoardGateway = {
    getSnapshot: () => Promise.reject(new Error('unused')),
    createAgent: () => Promise.reject(new Error('unused')),
    openAgentWindow: () => Promise.reject(new Error('unused')),
    pickUpAgent: (...args) => record('pickUpAgent', args, {} as PickUpAgentResponse),
    listClosedChats: () => Promise.reject(new Error('unused')),
    createItem: (...args) => record('createItem', args, item),
    updateItem: (...args) => record('updateItem', args, item),
    deleteItem: (...args) => record('deleteItem', args, undefined),
  };
  return { gateway, calls };
};

const boardId = crypto.randomUUID() as BoardId;
const itemId = crypto.randomUUID() as ItemId;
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

    queue.enqueue({
      kind: 'createItem',
      itemId,
      boardId,
      input: { id: itemId, kind: 'note', x: 0, y: 0 },
    });
    queue.enqueue(
      { kind: 'updateItem', itemId, patch: { data: { text: 'h' } } },
      { debounceMs: 400 },
    );
    queue.enqueue(
      { kind: 'updateItem', itemId, patch: { data: { text: 'hi' } } },
      { debounceMs: 400 },
    );
    queue.enqueue({ kind: 'updateItem', itemId, patch: { x: 50, y: 60 } });
    await vi.advanceTimersByTimeAsync(1000);

    expect(calls.map((c) => c.method)).toEqual(['createItem']);
    expect(queue.status).toMatchObject({ state: 'saving', pending: 2 });

    calls[0]?.resolve();
    await settle();
    expect(calls.map((c) => c.method)).toEqual(['createItem', 'updateItem']);
    expect(calls[1]?.args).toEqual([itemId, { data: { text: 'hi' }, x: 50, y: 60 }]);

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

    queue.enqueue({ kind: 'updateItem', itemId, patch: { data: { text: 'a' } } });
    calls[0]?.reject(new GatewayError('server down', true));
    await settle();
    expect(queue.status.state).toBe('retrying');
    expect(calls).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(499);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.args).toEqual([itemId, { data: { text: 'a' } }]);

    calls[1]?.reject(new GatewayError('item not found', false));
    await settle();
    expect(failures).toHaveLength(1);
    expect(queue.status).toEqual({ state: 'error', pending: 0, lastError: 'item not found' });
  });

  it('drops a never-sent item entirely when it is deleted', async () => {
    const { gateway, calls } = fakeGateway();
    const queue = new SaveQueue({ gateway });
    const other = crypto.randomUUID() as ItemId;

    queue.enqueue(
      { kind: 'updateItem', itemId: other, patch: { data: { text: 'x' } } },
      { debounceMs: 400 },
    );
    queue.enqueue({ kind: 'deleteItem', itemId: other });
    await settle();
    expect(calls.map((c) => c.method)).toEqual(['deleteItem']);

    const fresh = crypto.randomUUID() as ItemId;
    queue.enqueue(
      {
        kind: 'createItem',
        itemId: fresh,
        boardId,
        input: { id: fresh, kind: 'note', x: 0, y: 0 },
      },
      { debounceMs: 400 },
    );
    queue.enqueue({ kind: 'deleteItem', itemId: fresh });
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(1);
  });

  it('still sends a pickup, with its typed message, when its window is closed first', async () => {
    const { gateway, calls } = fakeGateway();
    const queue = new SaveQueue({ gateway });
    const fromAgentId = crypto.randomUUID() as AgentId;
    const input = {
      agentId: crypto.randomUUID() as AgentId,
      itemId,
      x: 0,
      y: 0,
      messageId: crypto.randomUUID() as MessageId,
      text: 'carry on',
      attachments: [],
    };
    const op: SaveOp = {
      kind: 'pickUpAgent',
      itemId,
      workspaceId: crypto.randomUUID() as WorkspaceId,
      fromAgentId,
      input,
      agent: {} as Agent,
      pickedUpFrom: { itemId: null, title: 'Old' },
    };
    queue.enqueue(op, { debounceMs: 400 });
    queue.enqueue({ kind: 'updateItem', itemId, patch: { x: 80 } }, { debounceMs: 400 });
    queue.enqueue({ kind: 'deleteItem', itemId });
    await settle();
    expect(calls.map((c) => c.method)).toEqual(['pickUpAgent']);
    expect(calls[0]?.args).toEqual([fromAgentId, { ...input, x: 80 }]);
    calls[0]?.resolve();
    await settle();
    expect(calls.map((c) => c.method)).toEqual(['pickUpAgent', 'deleteItem']);
  });

  it('folds geometry into an unsent agent create but sends z separately', () => {
    const create: SaveOp = {
      kind: 'createAgent',
      itemId,
      workspaceId: crypto.randomUUID() as WorkspaceId,
      input: { agentId: crypto.randomUUID() as AgentId, itemId, x: 0, y: 0 },
    };
    expect(coalesce(create, { kind: 'updateItem', itemId, patch: { x: 24, width: 480 } })).toEqual({
      ...create,
      input: { ...create.input, x: 24, width: 480 },
    });
    expect(coalesce(create, { kind: 'updateItem', itemId, patch: { x: 24, z: 3 } })).toBeNull();
  });
});
