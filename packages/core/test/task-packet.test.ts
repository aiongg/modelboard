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
        handled: 28,
        previousSession: previous,
      },
      handoff: {
        summary: 'Where things stand.',
        nextStep: 'Ship the parser.',
        openQuestions: [],
        author: previous,
        cardId: 'handoff-line',
      },
      earlierHandoffs: 41,
      talk: Array.from({ length: 60 }, (_, i) => ({
        at: `2026-12-20T01:00:${String(i).padStart(2, '0')}.000Z` as Timestamp,
        author: i % 2 === 0 ? null : previous,
        text: `Talk ${String(i)}. ${'z'.repeat(1_000)}`,
      })),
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
    expect(packet).toContain('28 earlier messages from other agents are left out');
    expect(packet).toContain('You work on this task as one of its sessions.');
    // The conversation's end comes last, before the reminder to go on from it.
    expect(packet).toContain('Talk 59.');
    expect(packet).not.toContain('Talk 0.');
    expect(packet.indexOf('Talk 58.')).toBeLessThan(packet.indexOf('Talk 59.'));
    expect(packet.indexOf('Talk 59.')).toBeLessThan(
      packet.indexOf('You continue the conversation above.'),
    );
    expect(composeTaskPacket(input, false)).not.toContain('Talk 59.');
    // task_get shows the handoff too, so a session without its packet can recover it.
    expect(composeTaskPacket(input, false)).toContain('Next step: Ship the parser.');
  });

  it('lists open sub-tasks and only counts closed ones, with how to list them', () => {
    const child = (n: number, lifecycle: 'open' | 'done' | 'dropped') => ({
      key: `DS-31.${String(n)}`,
      title: `Part ${String(n)}`,
      lifecycle,
      state: '',
      stall: null,
    });
    const input: TaskPacketInput = {
      task: { id: newTaskId(), title: 'Lead', lifecycle: 'open', state: '' } as unknown as Task,
      key: 'DS-31',
      brief: null,
      briefId: null,
      briefAuthor: null,
      parent: null,
      requester: null,
      cards: [],
      asks: [],
      children: [child(1, 'done'), child(2, 'open'), child(3, 'dropped')],
      dependsOn: [],
      since: null,
      handoff: null,
      earlierHandoffs: 0,
      talk: [],
      note: null,
      catchup: '',
    };

    const packet = composeTaskPacket(input, true);

    expect(packet).toContain('- DS-31.2 Part 2 (open)');
    expect(packet).not.toContain('Part 1');
    expect(packet).not.toContain('Part 3');
    expect(packet).toContain(
      '- 2 closed: list them with task_list({taskId: "DS-31", scope: "children", lifecycle: "closed"})',
    );
  });
});
