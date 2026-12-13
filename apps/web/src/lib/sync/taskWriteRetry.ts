import type { TaskWrite } from '../core/taskWrites.ts';
import { GatewayError, isRetryable } from '../ports/errors.ts';

/** Attempts a place gets while the chat or task it names may not have reached the server. */
export const PLACE_NOT_FOUND_ATTEMPTS = 6;

/**
 * Whether a failed write stays queued. A place can reach the server before the write that
 * creates what it places (they travel in different queues), so its "not found" is retried a
 * bounded number of times.
 */
export const shouldRetryTaskWrite = (
  write: TaskWrite,
  error: unknown,
  failures: number,
): boolean => {
  if (isRetryable(error)) return true;
  return (
    write.kind === 'place' &&
    error instanceof GatewayError &&
    error.code === 'not_found' &&
    failures < PLACE_NOT_FOUND_ATTEMPTS
  );
};
