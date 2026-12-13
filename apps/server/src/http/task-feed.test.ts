import {
  newItemId,
  newTaskId,
  NOT_A_CARD,
  type BoardItem,
  type Timestamp,
} from '@modelboard/shared';
import { expect, it } from 'vitest';
import { toFeedMessage } from './task-feed.ts';

it('feeds a posted task card as a brief', () => {
  const at = '2026-12-13T10:00:00.000Z' as Timestamp;
  const taskId = newTaskId();
  const item = {
    id: newItemId(),
    kind: 'note',
    ...NOT_A_CARD,
    taskId,
    createdAt: at,
    updatedAt: at,
    data: { text: 'brief', color: 'pink' },
  } as unknown as BoardItem;

  expect(toFeedMessage({ type: 'card.upserted', item })).toMatchObject({
    type: 'brief.upserted',
    brief: { taskId, itemId: item.id, text: 'brief' },
  });
});
