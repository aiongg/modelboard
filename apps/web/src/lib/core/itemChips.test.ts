import type { ItemId, TaskId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { itemOpening } from './itemChips.ts';

const item = 'item-1' as ItemId;
const own = 'task-own' as TaskId;
const sub = 'task-sub' as TaskId;
const notes = 'task-notes' as TaskId;

describe('where a chip opens its item', () => {
  it('opens every item in the rail of the shown task, naming the task of one from elsewhere', () => {
    expect(itemOpening(item, own, own, true)).toEqual({
      in: 'rail',
      target: { kind: 'card', cardId: item },
    });
    expect(itemOpening(item, sub, own, true)).toEqual({
      in: 'rail',
      target: { kind: 'card', cardId: item, taskId: sub },
    });
    expect(itemOpening(item, notes, own, true)).toEqual({
      in: 'rail',
      target: { kind: 'card', cardId: item, taskId: notes },
    });
  });

  it("opens on the item's task page where there is no rail", () => {
    expect(itemOpening(item, notes, null, false)).toEqual({
      in: 'task',
      taskId: notes,
      itemId: item,
    });
    expect(itemOpening(item, null, null, false)).toBeNull();
  });
});
