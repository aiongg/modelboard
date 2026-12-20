import { MESSAGE_TEXT_MAX, newAgentId, newTaskId } from '@modelboard/shared';
import type { Task, Timestamp } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { composeTaskPacket } from '../src/index.ts';
import type { TaskPacketInput } from '../src/index.ts';

describe('composeTaskPacket', () => {
  it('fits one message, keeping the handoff, when the brief and messages since are huge', () => {
    const author = newAgentId();
    const previous = newAgentId();
    const task = {
      id: newTaskId(),
      title: 'Big task',
      lifecycle: 'open',
      ownerReview: false,
      review: null,
      state: 'Halfway.',
    } as unknown as Task;
    const input: TaskPacketInput = {
      task,
      key: 'DS-31',
      brief: 'Do the work. '.repeat(10_000),
      briefId: 'brief-card',
      briefAuthor: null,
      parent: null,
      requester: null,
      cards: Array.from({ length: 300 }, (_, i) => ({
        id: `card-${String(i)}`,
        kind: 'file',
        title: `File ${String(i)}`,
        summary: 'x'.repeat(200),
        pinned: false,
        superseded: false,
      })),
      asks: [],
      children: [],
      dependsOn: [],
      since: {
        answers: [],
        messages: Array.from({ length: 200 }, (_, i) => ({
          at: `2026-12-20T00:00:${String(i % 60).padStart(2, '0')}.000Z` as Timestamp,
          from: author,
          text: `Update ${String(i)}: ${'y'.repeat(3_000)}`,
        })),
        previousSession: previous,
      },
      handoff: {
        summary: 'Where things stand.',
        nextStep: 'Ship the parser.',
        openQuestions: [],
        author: previous,
        cardId: 'handoff-line',
      },
      note: null,
      catchup: 'Decide the format.',
    };

    const packet = composeTaskPacket(input, true);

    expect(packet.length).toBeLessThan(MESSAGE_TEXT_MAX - 5_000);
    expect(packet).toContain('Next step: Ship the parser.');
    expect(packet).toContain('Decide the format.');
    expect(packet).toContain('read the full brief with resource_read brief-card');
    // The newest messages stay; the earliest are counted, with where to read them.
    expect(packet).toContain('Update 199:');
    expect(packet).not.toContain('Update 0:');
    expect(packet).toMatch(/- \d+ earlier messages left out/);
    expect(packet).toContain('You work on this task as one of its sessions.');
    // task_get shows the handoff too, so a session without its packet can recover it.
    expect(composeTaskPacket(input, false)).toContain('Next step: Ship the parser.');
  });
});
