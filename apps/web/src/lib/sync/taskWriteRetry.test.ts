import { newAgentId, type Timestamp } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import type { TaskWrite } from '../core/taskWrites.ts';
import { GatewayError } from '../ports/errors.ts';
import { PLACE_NOT_FOUND_ATTEMPTS, createTaskWriteRetry } from './taskWriteRetry.ts';

const place: TaskWrite = {
  kind: 'place',
  ref: { kind: 'chat', id: newAgentId(), machine: null },
  index: 0,
};
const now = '2026-12-13T10:00:00.000Z' as Timestamp;
const notFound = new GatewayError('missing', false, { code: 'not_found' });

describe('createTaskWriteRetry', () => {
  const attemptsUntilDropped = (retry: (w: TaskWrite, e: unknown) => boolean): number => {
    let n = 1;
    while (retry(place, notFound)) n += 1;
    return n;
  };

  it('retries a place that finds nothing yet, a bounded number of times', () => {
    expect(attemptsUntilDropped(createTaskWriteRetry())).toBe(PLACE_NOT_FOUND_ATTEMPTS);
  });

  it('retries a chat close that finds nothing yet like a place', () => {
    const close: TaskWrite = { kind: 'closeChat', agentId: newAgentId(), at: now };
    const retry = createTaskWriteRetry();
    let n = 1;
    while (retry(close, notFound)) n += 1;
    expect(n).toBe(PLACE_NOT_FOUND_ATTEMPTS);
  });

  it('does not count network failures toward the not-found cap', () => {
    const retry = createTaskWriteRetry();
    const down = new GatewayError('down', true);
    for (let i = 0; i < 20; i++) expect(retry(place, down)).toBe(true);
    expect(attemptsUntilDropped(retry)).toBe(PLACE_NOT_FOUND_ATTEMPTS);
  });

  it('counts only consecutive not-found answers', () => {
    const retry = createTaskWriteRetry();
    for (let i = 0; i < PLACE_NOT_FOUND_ATTEMPTS - 1; i++)
      expect(retry(place, notFound)).toBe(true);
    expect(retry(place, new GatewayError('down', true))).toBe(true);
    expect(attemptsUntilDropped(retry)).toBe(PLACE_NOT_FOUND_ATTEMPTS);
  });

  it('drops other writes on not found, and any write on another permanent error', () => {
    const update: TaskWrite = { kind: 'update', taskId: 'x' as never, patch: {} };
    expect(createTaskWriteRetry()(update, notFound)).toBe(false);
    expect(createTaskWriteRetry()(place, new GatewayError('bad', false, { code: 'invalid' }))).toBe(
      false,
    );
    expect(createTaskWriteRetry()(place, new GatewayError('down', true))).toBe(true);
  });
});
