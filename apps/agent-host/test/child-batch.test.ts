import type { TaskId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import {
  addChildEvent,
  CHILD_BATCH_MS,
  NO_BATCHES,
  takeDueBatches,
} from '../src/tasks/child-batch.ts';

const parent = 'p' as TaskId;
const other = 'q' as TaskId;
const child = (n: number) => `c${String(n)}` as TaskId;

describe('sub-task event batches', () => {
  it('collect for 30 s from the first event, one batch per parent, latest event per child', () => {
    let { state, opened } = addChildEvent(
      NO_BATCHES,
      parent,
      { childId: child(1), kind: 'stalled', text: 'a' },
      0,
    );
    expect(opened).toBe(CHILD_BATCH_MS);
    ({ state, opened } = addChildEvent(
      state,
      parent,
      { childId: child(2), kind: 'closed', text: 'b' },
      10_000,
    ));
    expect(opened).toBeNull();
    ({ state, opened } = addChildEvent(
      state,
      parent,
      { childId: child(1), kind: 'stalled', text: 'a2' },
      20_000,
    ));
    expect(opened).toBeNull();
    ({ state, opened } = addChildEvent(
      state,
      other,
      { childId: child(3), kind: 'closed', text: 'c' },
      25_000,
    ));
    expect(opened).toBe(25_000 + CHILD_BATCH_MS);

    const early = takeDueBatches(state, CHILD_BATCH_MS - 1);
    expect(early.due).toEqual([]);
    const first = takeDueBatches(state, CHILD_BATCH_MS);
    expect(first.due).toEqual([
      {
        target: parent,
        events: [
          { childId: child(2), kind: 'closed', text: 'b' },
          { childId: child(1), kind: 'stalled', text: 'a2' },
        ],
      },
    ]);
    // A new event for the parent opens a new batch; the other parent's is still waiting.
    const again = addChildEvent(
      first.state,
      parent,
      { childId: child(4), kind: 'closed', text: 'd' },
      CHILD_BATCH_MS,
    );
    expect(again.opened).toBe(2 * CHILD_BATCH_MS);
    expect(takeDueBatches(again.state, 25_000 + CHILD_BATCH_MS).due.map((d) => d.target)).toEqual([
      other,
    ]);
  });
});
