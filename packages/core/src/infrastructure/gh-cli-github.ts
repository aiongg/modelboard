import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GithubNumbers, GithubRepo, toTimestamp } from '@modelboard/shared';
import type { GithubItemsResponse } from '@modelboard/shared';
import type { GithubSource } from '../domain/ports.ts';
import { buildQuery, GithubQueryError, mapGraphqlResponse } from './github-graphql.ts';

const run = promisify(execFile);

interface ExecError {
  code?: string | number;
  stdout?: string;
  stderr?: string;
  killed?: boolean;
}

const asExecError = (error: unknown): ExecError =>
  typeof error === 'object' && error !== null ? error : {};

const parseJson = (text: string | undefined): unknown => {
  try {
    return JSON.parse(text ?? '');
  } catch {
    return undefined;
  }
};

/** Reads issues and pull requests with the authenticated `gh` CLI, run without a shell. */
export class GhCliGithub implements GithubSource {
  readonly #command: string;
  readonly #timeoutMs: number;

  constructor(command = 'gh', timeoutMs = 8_000) {
    this.#command = command;
    this.#timeoutMs = timeoutMs;
  }

  async items(repo: string, numbers: readonly number[], cwd: string): Promise<GithubItemsResponse> {
    const [owner, name] = GithubRepo.parse(repo).split('/');
    GithubNumbers.parse(numbers);
    const fetchedAt = (): string => toTimestamp(new Date());
    if (numbers.length === 0) return { ok: true, items: [], fetchedAt: fetchedAt() };
    const args = [
      'api',
      'graphql',
      '-f',
      `query=${buildQuery(numbers)}`,
      '-f',
      `owner=${owner ?? ''}`,
      '-f',
      `name=${name ?? ''}`,
    ];
    let stdout: string | undefined;
    try {
      ({ stdout } = await run(this.#command, args, {
        cwd,
        timeout: this.#timeoutMs,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      }));
    } catch (error) {
      const failed = asExecError(error);
      // `gh` exits non-zero when any number is unknown, yet still prints the other items.
      const partial = parseJson(failed.stdout);
      if (partial === undefined) return { ok: false, message: this.#explain(failed) };
      stdout = failed.stdout;
    }
    try {
      return {
        ok: true,
        items: mapGraphqlResponse(parseJson(stdout), numbers),
        fetchedAt: fetchedAt(),
      };
    } catch (error) {
      if (error instanceof GithubQueryError) return { ok: false, message: error.message };
      return { ok: false, message: 'GitHub sent a response this app cannot read' };
    }
  }

  #explain(error: ExecError): string {
    if (error.code === 'ENOENT') return 'The gh command is not installed on this machine';
    if (error.killed === true) return 'GitHub did not answer in time';
    const text = (error.stderr ?? '').trim();
    if (/gh auth login|not logged in|authentication/i.test(text)) {
      return 'gh is not signed in to GitHub; run gh auth login on this machine';
    }
    return text === '' ? 'Could not reach GitHub' : (text.split('\n')[0] ?? text);
  }
}
