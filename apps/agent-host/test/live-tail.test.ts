import type { AgentId, EntryId, Timestamp } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { LiveTail } from '../src/sessions/live-tail.ts';

const agentId = 'aaaaaaaa-0000-4000-8000-000000000001' as AgentId;
const at = '2026-01-02T03:04:05.000Z' as Timestamp;

describe('LiveTail', () => {
  it('keeps its newest entries when the file never confirms any, and says so once', () => {
    let overflows = 0;
    const tail = new LiveTail(() => 1_000, { max: 3, onOverflow: () => overflows++ });
    for (let i = 1; i <= 5; i++) {
      tail.put({
        id: `e${String(i)}` as EntryId,
        agentId,
        createdAt: at,
        kind: 'notice',
        text: '',
      });
    }
    expect(tail.entries().map((e) => e.id)).toEqual(['e3', 'e4', 'e5']);
    expect(overflows).toBe(1);
  });
});
