/**
 * The SDK could not fork the session because of what its file holds (the session or message is
 * missing, or nothing comes before the fork point). Trying again gives the same answer.
 */
export class UnforkableSessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnforkableSessionError';
  }
}

/** The messages `forkSession` throws about the session's data, as opposed to I/O failures. */
const SESSION_DATA_ERROR =
  /^(Session \S+ (not found|has no messages to fork)|Message \S+ not found in session|Invalid sessionId)/;

/** `err` from `forkSession`, as an UnforkableSessionError when it is about the session's data. */
export const classifyForkError = (err: unknown): unknown =>
  err instanceof Error && SESSION_DATA_ERROR.test(err.message)
    ? new UnforkableSessionError(err.message)
    : err;
