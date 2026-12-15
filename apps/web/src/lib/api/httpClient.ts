import { ApiErrorBody, type MachineId } from '@modelboard/shared';
import type { z } from 'zod';
import { GatewayError } from '../ports/errors.ts';

export type ApiErrorKind = 'network' | 'timeout' | 'http' | 'invalid_response';

/**
 * A failed HTTP call. Network failures, timeouts, 408, 429, 5xx and `machine_moving` are
 * retryable; other 4xx responses and responses that don't match the contract are permanent.
 */
export class ApiError extends GatewayError {
  readonly kind: ApiErrorKind;
  readonly status: number | null;
  readonly body: ApiErrorBody | null;

  constructor(
    kind: ApiErrorKind,
    message: string,
    details: { status?: number; body?: ApiErrorBody; cause?: unknown } = {},
  ) {
    const status = details.status ?? null;
    // A write refused while its machine's data moves to the hub goes through once the move ends.
    const retryable =
      kind === 'network' ||
      kind === 'timeout' ||
      details.body?.error.code === 'machine_moving' ||
      (kind === 'http' && status !== null && (status >= 500 || status === 408 || status === 429));
    super(message, retryable, { cause: details.cause, code: details.body?.error.code });
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.body = details.body ?? null;
  }
}

export interface HttpClientOptions {
  /** Prefix for every path; empty means same origin. */
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
  /** Called on every 401, so the app can return to the login page. */
  readonly onUnauthorized?: () => void;
}

export interface HttpClient {
  /** `signal` cancels the request; it then rejects with a `network` error. */
  get<T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T>;
  post<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T>;
  patch<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T>;
  put<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T>;
  /** POST for endpoints that answer with no body (204). */
  postEmpty(path: string, body?: unknown): Promise<void>;
  /** PUT for endpoints that answer with no body (204). */
  putEmpty(path: string, body: unknown): Promise<void>;
  delete(path: string, body?: unknown): Promise<void>;
  /**
   * The same client for requests about `machine`'s own computer (history index, Claude
   * accounts, models, folders, opening a folder as a project), which the hub answers for it
   * when given `?machine=`; `null` is the hub's own computer.
   */
  on(machine: MachineId | null): HttpClient;
  /** The same client with another timeout, for requests known to take long. */
  withTimeout(timeoutMs: number): HttpClient;
}

const DEFAULT_TIMEOUT_MS = 10_000;

/** Paths the hub answers about a machine's own computer when given `?machine=<id>`. */
const MACHINE_QUERY_PATH =
  /^\/api\/(?:history(?:\/|\?|$)|claude-accounts(?:\/|\?|$)|models(?:\?|$)|fs\/dirs(?:\?|$)|projects(?:\?|$))/;

/** `path` as asked about `machine`'s computer; every other path is the hub's own. */
export const machinePath = (path: string, machine: MachineId | null): string =>
  machine !== null && MACHINE_QUERY_PATH.test(path)
    ? `${path}${path.includes('?') ? '&' : '?'}machine=${encodeURIComponent(machine)}`
    : path;

export const createHttpClient = (
  options: HttpClientOptions = {},
  machine?: MachineId | null,
): HttpClient => {
  const baseUrl = options.baseUrl ?? '';
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const doFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  async function send(
    method: string,
    path: string,
    body?: unknown,
    cancel?: AbortSignal,
  ): Promise<Response> {
    const url = `${baseUrl}${machinePath(path, machine ?? null)}`;
    const headers: Record<string, string> = { Accept: 'application/json' };
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout;
    const init: RequestInit = { method, headers, signal };
    // The api refuses writes without a JSON content type (CSRF guard), even bodyless ones.
    if (method !== 'GET') headers['Content-Type'] = 'application/json';
    if (body !== undefined) init.body = JSON.stringify(body);

    let response: Response;
    try {
      response = await doFetch(url, init);
    } catch (error) {
      if (timeout.aborted) {
        throw new ApiError('timeout', `${method} ${path} timed out after ${timeoutMs} ms`, {
          cause: error,
        });
      }
      throw new ApiError('network', `${method} ${path} failed: network unavailable`, {
        cause: error,
      });
    }

    if (!response.ok) {
      if (response.status === 401) options.onUnauthorized?.();
      const parsed = ApiErrorBody.safeParse(await readJson(response));
      const message = parsed.success
        ? parsed.data.error.message
        : `${method} ${path} failed with HTTP ${response.status}`;
      throw new ApiError('http', message, {
        status: response.status,
        ...(parsed.success ? { body: parsed.data } : {}),
      });
    }
    return response;
  }

  async function sendAndParse<T>(
    method: string,
    path: string,
    body: unknown,
    schema: z.ZodType<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await send(method, path, body, signal);
    const parsed = schema.safeParse(await readJson(response));
    if (!parsed.success) {
      throw new ApiError('invalid_response', `${method} ${path} returned an unexpected body`, {
        status: response.status,
        cause: parsed.error,
      });
    }
    return parsed.data;
  }

  return {
    get: (path, schema, signal) => sendAndParse('GET', path, undefined, schema, signal),
    post: (path, body, schema) => sendAndParse('POST', path, body, schema),
    patch: (path, body, schema) => sendAndParse('PATCH', path, body, schema),
    put: (path, body, schema) => sendAndParse('PUT', path, body, schema),
    postEmpty: async (path, body) => {
      await send('POST', path, body);
    },
    putEmpty: async (path, body) => {
      await send('PUT', path, body);
    },
    delete: async (path, body) => {
      await send('DELETE', path, body);
    },
    on: (other) => createHttpClient(options, other),
    withTimeout: (ms) => createHttpClient({ ...options, timeoutMs: ms }, machine),
  };
};

/** Reads a JSON body, or returns undefined for an empty or non-JSON body. */
const readJson = async (response: Response): Promise<unknown> => {
  try {
    const text = await response.text();
    return text === '' ? undefined : (JSON.parse(text) as unknown);
  } catch {
    return undefined;
  }
};
