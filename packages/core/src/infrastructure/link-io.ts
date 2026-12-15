import {
  InvalidInputError,
  NotFoundError,
  PathNotAllowedError,
  UnavailableError,
} from '../domain/errors.ts';
import type { FileSystem, GithubSource, GitSource, IoPorts, TextSearch } from '../domain/ports.ts';

/**
 * The ports of a machine's computer, reached over its link: each method is one
 * `POST /api/runner/io/<port>/<method>` with `{ args }` and answered `{ result }`. These are
 * the methods the runner serves; `home` is how a remote `FileSystem` tells its home directory.
 */
export const IO_METHODS = {
  fs: [
    'home',
    'realDir',
    'listDirs',
    'mkdir',
    'isGitRepo',
    'gitRemoteUrls',
    'statInside',
    'listInside',
    'listAll',
    'readHead',
    'writeNewInside',
  ],
  git: ['branches', 'files', 'patch', 'blob', 'headInBase', 'remoteUrl', 'fetchRefs'],
  github: ['items', 'detail', 'pullRequestDiff'],
  textSearch: ['search'],
} as const satisfies Record<keyof IoPorts, readonly string[]>;

export type IoPortName = keyof typeof IO_METHODS;

/** Where the path in a call's first argument may be: the home directory, or a project folder. */
export const IO_PATH_SCOPE: Record<IoPortName, Partial<Record<string, 'home' | 'project'>>> = {
  fs: {
    realDir: 'home',
    listDirs: 'home',
    mkdir: 'home',
    isGitRepo: 'home',
    gitRemoteUrls: 'home',
    statInside: 'project',
    listInside: 'project',
    listAll: 'project',
    readHead: 'project',
    writeNewInside: 'project',
  },
  git: {
    branches: 'project',
    files: 'project',
    patch: 'project',
    blob: 'project',
    headInBase: 'project',
    remoteUrl: 'project',
    fetchRefs: 'project',
  },
  // The folder is the last argument of each method.
  github: { items: 'project', detail: 'project', pullRequestDiff: 'project' },
  textSearch: { search: 'project' },
};

/** Which argument holds the path that `IO_PATH_SCOPE` limits. */
export const ioPathArg = (port: IoPortName): number => (port === 'github' ? 2 : 0);

/** A call's one transport: resolves to the method's result, or throws as the method does. */
export type IoCall = (
  port: IoPortName,
  method: string,
  args: unknown[],
  signal?: AbortSignal,
) => Promise<unknown>;

const BYTES = '$bytes';

/** JSON-safe form of a value: bytes become `{ $bytes: <base64> }`. */
export const toWire = (value: unknown): unknown => {
  if (value instanceof Uint8Array) return { [BYTES]: Buffer.from(value).toString('base64') };
  if (Array.isArray(value)) return value.map(toWire);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toWire(v)]));
  }
  return value;
};

export const fromWire = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(fromWire);
  if (typeof value === 'object' && value !== null) {
    const bytes = (value as Record<string, unknown>)[BYTES];
    if (typeof bytes === 'string' && Object.keys(value).length === 1) {
      return new Uint8Array(Buffer.from(bytes, 'base64'));
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fromWire(v)]));
  }
  return value;
};

/** The error a runner's api error body stands for, with the runner's message. */
export const ioErrorFromApi = (code: string, message: string): Error => {
  const keep = <E extends Error>(error: E): E => Object.assign(error, { message });
  switch (code) {
    case 'not_found':
      return keep(new NotFoundError('path', ''));
    case 'forbidden':
      return keep(new PathNotAllowedError(''));
    case 'validation_failed':
      return new InvalidInputError(message);
    case 'unavailable':
      return new UnavailableError(message);
    default:
      return new UnavailableError(message || 'The machine could not answer');
  }
};

/** The result of a call from the runner's answer; throws what the port's method threw. */
export const ioReply = (status: number, text: string): unknown => {
  let body: { result?: unknown; error?: { code?: unknown; message?: unknown } } = {};
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    // Handled below.
  }
  // The answer is whole only when it parsed: a link that dropped mid-answer sends part of it.
  if (status === 200 && 'result' in body) return fromWire(body.result);
  const { code, message } = body.error ?? {};
  if (typeof code === 'string' && typeof message === 'string') throw ioErrorFromApi(code, message);
  throw new UnavailableError(`The machine answered ${String(status)}`);
};

/** A call's abort signal and its arguments without it (it never crosses the link). */
const withoutSignal = (args: unknown[]): { args: unknown[]; signal?: AbortSignal } => {
  const last = args[args.length - 1];
  if (typeof last === 'object' && last !== null && 'signal' in last) {
    const { signal, ...rest } = last as { signal?: unknown };
    if (signal instanceof AbortSignal) return { args: [...args.slice(0, -1), rest], signal };
  }
  return { args };
};

const remote = (port: IoPortName, call: IoCall): unknown =>
  Object.fromEntries(
    IO_METHODS[port].map((method) => [
      method,
      (...given: unknown[]) => {
        const { args, signal } = withoutSignal(given);
        return call(port, method, args, signal);
      },
    ]),
  );

/** The ports of a paired machine's computer, over `call`. */
export const linkIoPorts = (call: IoCall): IoPorts => ({
  fs: remote('fs', call) as FileSystem,
  git: remote('git', call) as GitSource,
  github: remote('github', call) as GithubSource,
  textSearch: remote('textSearch', call) as TextSearch,
});
