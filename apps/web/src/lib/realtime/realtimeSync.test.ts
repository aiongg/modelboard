import {
  newItemId,
  newTaskId,
  NOT_A_CARD,
  type BoardItem,
  type Timestamp,
} from '@modelboard/shared';
import { expect, it, vi } from 'vitest';
import { dispatchProjectEvent } from './realtimeSync.ts';

it('applies a task card from the project stream to the tasks store, not the canvas', () => {
  const at = '2026-12-13T10:00:00.000Z' as Timestamp;
  const item = {
    id: newItemId(),
    kind: 'note',
    ...NOT_A_CARD,
    taskId: newTaskId(),
    createdAt: at,
    updatedAt: at,
    data: { text: 'brief', color: 'pink' },
  } as unknown as BoardItem;
  const applyCard = vi.fn();
  const applyRemoteItem = vi.fn();

  dispatchProjectEvent(
    { type: 'card.upserted', item },
    { applyRemoteItem } as never,
    {} as never,
    { tasks: { applyCard } } as never,
  );

  expect(applyCard).toHaveBeenCalledWith(item);
  expect(applyRemoteItem).not.toHaveBeenCalled();
});
