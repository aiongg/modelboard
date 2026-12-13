import { newAgentId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import type { TaskWrite } from '../core/taskWrites.ts';
import { GatewayError } from '../ports/errors.ts';
import { PLACE_NOT_FOUND_ATTEMPTS, shouldRetryTaskWrite } from './taskWriteRetry.ts';

const place: TaskWrite = {
  kind: 'place',
  ref: { kind: 'chat', id: newAgentId(), machine: null },
  index: 0,
};
const notFound = new GatewayError('missing', false, { code: 'not_found' });

describe('shouldRetryTaskWrite', () => {
  it('retries a place that finds nothing yet, a bounded number of times', () => {
    expect(shouldRetryTaskWrite(place, notFound, 1)).toBe(true);
    expect(shouldRetryTaskWrite(place, notFound, PLACE_NOT_FOUND_ATTEMPTS)).toBe(false);
  });

  it('drops other writes on not found, and any write on another permanent error', () => {
    const update: TaskWrite = { kind: 'update', taskId: 'x' as never, patch: {} };
    expect(shouldRetryTaskWrite(update, notFound, 1)).toBe(false);
    expect(
      shouldRetryTaskWrite(place, new GatewayError('bad', false, { code: 'invalid' }), 1),
    ).toBe(false);
    expect(shouldRetryTaskWrite(place, new GatewayError('down', true), 1)).toBe(true);
  });
});
