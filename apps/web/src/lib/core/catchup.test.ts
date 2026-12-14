import { newTaskId, type TaskCatchup } from '@modelboard/shared';
import { expect, it } from 'vitest';
import { catchupShape } from './catchup.ts';

const catchup = (text: string): TaskCatchup => ({
  taskId: newTaskId(),
  text,
  updatedAt: null,
  updatedBy: null,
  refreshStartedAt: null,
  refreshError: null,
});

it('hides the section with no text and no chats, shows the header with chats, the text with text', () => {
  expect(catchupShape(null, 0)).toBe('hidden');
  expect(catchupShape(catchup(''), 0)).toBe('hidden');
  expect(catchupShape(null, 1)).toBe('header');
  expect(catchupShape(catchup(''), 2)).toBe('header');
  expect(catchupShape(catchup('Done: MD-1'), 0)).toBe('text');
  expect(catchupShape(catchup('Done: MD-1'), 1)).toBe('text');
});
