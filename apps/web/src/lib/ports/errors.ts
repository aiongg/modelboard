/**
 * Failure of a port call. `retryable` is true when repeating the same request may succeed
 * (network down, timeout, server error) and false when it never will (rejected input, missing
 * entity, unreadable response).
 */
export class GatewayError extends Error {
  readonly retryable: boolean;
  /** The server's error code, when it sent one. */
  readonly code: string | null;

  constructor(
    message: string,
    retryable: boolean,
    options?: ErrorOptions & { code?: string | undefined },
  ) {
    super(message, options);
    this.code = options?.code ?? null;
    this.name = 'GatewayError';
    this.retryable = retryable;
  }
}

/** Errors that are not GatewayErrors are programming errors, so they are never retried. */
export const isRetryable = (error: unknown): boolean =>
  error instanceof GatewayError && error.retryable;

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
