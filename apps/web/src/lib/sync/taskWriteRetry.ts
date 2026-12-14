import type { TaskWrite } from '../core/taskWrites.ts';
import { GatewayError, isRetryable } from '../ports/errors.ts';

/**
 * Attempts a place, adopt or chat close gets while the chat or task it names may not have
 * reached the server.
 */
export const PLACE_NOT_FOUND_ATTEMPTS = 6;

/**
 * Builds the retry rule for failed writes. A place, adopt or chat close can reach the server
 * before the write that creates what it names (a chat is created through the board's save
 * queue), so its "not found" is retried a
 * bounded number of times. Only consecutive "not found" answers to the same write count;
 * network errors retry indefinitely and reset the count.
 */
export const createTaskWriteRetry = (): ((write: TaskWrite, error: unknown) => boolean) => {
  const notFoundAttempts = new WeakMap<TaskWrite, number>();
  return (write, error) => {
    if (isRetryable(error)) {
      notFoundAttempts.delete(write);
      return true;
    }
    if (
      (write.kind !== 'place' && write.kind !== 'adopt' && write.kind !== 'closeChat') ||
      !(error instanceof GatewayError) ||
      error.code !== 'not_found'
    ) {
      return false;
    }
    const attempts = (notFoundAttempts.get(write) ?? 0) + 1;
    notFoundAttempts.set(write, attempts);
    return attempts < PLACE_NOT_FOUND_ATTEMPTS;
  };
};
