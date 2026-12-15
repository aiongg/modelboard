import type { MachineMovePreview } from '@modelboard/shared';
import { expect, it } from 'vitest';
import { moveCounts, moveJoins, moveStatus } from './machineMove.ts';

it('says where a move stands and what it would bring', () => {
  expect(moveStatus({ mode: 'instance' })).toBeNull();
  expect(moveStatus({ mode: 'moving', move: { phase: 'snapshot' } })?.text).toBe(
    'Copying its data…',
  );
  expect(moveStatus({ mode: 'instance', move: { phase: 'failed', error: 'No hello' } })).toEqual({
    text: 'The move failed',
    error: 'No hello',
    done: false,
  });
  expect(moveStatus({ mode: 'runner' })?.text).toBe('Runs for this instance');

  const preview: MachineMovePreview = {
    preview: {
      schema: 24,
      outboxSeq: 0,
      counts: { tasks: 12, agents: 1 },
      projects: [{ id: 'p1', key: null, path: '/Users/me/code', remotes: [] }],
    },
    joins: [{ projectId: 'p1', key: null, joinsKey: 'CG' }],
  };
  expect(moveCounts(preview)).toBe('1 project · 12 tasks · 1 chat or session');
  expect(moveJoins(preview)).toEqual(['/Users/me/code: tasks take CG numbers']);
  expect(moveCounts({ refusal: 'Offline', joins: [] })).toBeNull();
});
