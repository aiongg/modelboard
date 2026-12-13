import type { TaskId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import type { ChildEvent } from '../src/tasks/child-batch.ts';
import {
  addChildEvent,
  CHILD_BATCH_MS,
  NO_BATCHES,
  takeDueBatches,
} from '../src/tasks/child-batch.ts';

const parent = 'p' as TaskId;
const other = 'q' as TaskId;
const ev = (child: number, kind: ChildEvent['kind'], text: string): ChildEvent => ({
  childId: `c${String(child)}` as TaskId,
  kind,
  text,
  sourceIds: [text],
});

describe('sub-task event batches', () => {
  it('collect for 30 s from the first event, one batch per parent, latest event per child', () => {
    let { state, opened } = addChildEvent(NO_BATCHES, parent, ev(1, 'stalled', 'a'), 0);
    expect(opened).toBe(CHILD_BATCH_MS);
    ({ state, opened } = addChildEvent(state, parent, ev(2, 'closed', 'b'), 10_000));
    expect(opened).toBeNull();
    ({ state, opened } = addChildEvent(state, parent, ev(1, 'stalled', 'a2'), 20_000));
    expect(opened).toBeNull();
    ({ state, opened } = addChildEvent(state, other, ev(3, 'closed', 'c'), 25_000));
    expect(opened).toBe(25_000 + CHILD_BATCH_MS);

    expect(takeDueBatches(state, CHILD_BATCH_MS - 1).due).toEqual([]);
    const first = takeDueBatches(state, CHILD_BATCH_MS);
    // The replaced event's source stays, so both are marked delivered.
    expect(first.due).toEqual([
      {
        target: parent,
        events: [ev(2, 'closed', 'b'), { ...ev(1, 'stalled', 'a2'), sourceIds: ['a', 'a2'] }],
      },
    ]);
    // A new event for the parent opens a new batch; the other parent's is still waiting.
    const again = addChildEvent(first.state, parent, ev(4, 'closed', 'd'), CHILD_BATCH_MS);
    expect(again.opened).toBe(2 * CHILD_BATCH_MS);
    expect(takeDueBatches(again.state, 25_000 + CHILD_BATCH_MS).due.map((d) => d.target)).toEqual([
      other,
    ]);
  });
});
