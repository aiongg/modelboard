import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GithubNumbers, GithubRepo, toTimestamp } from '@modelboard/shared';
import type { GithubDetailResponse, GithubItemsResponse } from '@modelboard/shared';
import { z } from 'zod';
import type { GithubSource } from '../domain/ports.ts';
import {
  buildQuery,
  DETAIL_QUERY,
  GithubQueryError,
  mapGraphqlDetail,
  mapGraphqlResponse,
} from './github-graphql.ts';

const GithubDetailNumber = z.number().int().positive();

const run = promisify(execFile);

/** Largest `gh pr diff` output read; a larger pull request shows a message instead. */
const DIFF_MAX_BYTES = 32 * 1024 * 1024;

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

  readonly #diffTimeoutMs: number;

  constructor(command = 'gh', timeoutMs = 8_000, diffTimeoutMs = 30_000) {
    this.#command = command;
    this.#timeoutMs = timeoutMs;
    this.#diffTimeoutMs = diffTimeoutMs;
  }

  async items(repo: string, numbers: readonly number[], cwd: string): Promise<GithubItemsResponse> {
    GithubRepo.parse(repo);
    GithubNumbers.parse(numbers);
    const fetchedAt = (): string => toTimestamp(new Date());
    if (numbers.length === 0) return { ok: true, items: [], fetchedAt: fetchedAt() };
    return this.#graphql<GithubItemsResponse>(repo, buildQuery(numbers), [], cwd, (json) => ({
      ok: true,
      items: mapGraphqlResponse(json, numbers),
      fetchedAt: fetchedAt(),
    }));
  }

  async detail(repo: string, number: number, cwd: string): Promise<GithubDetailResponse> {
    GithubRepo.parse(repo);
    GithubDetailNumber.parse(number);
    return this.#graphql<GithubDetailResponse>(
      repo,
      DETAIL_QUERY,
      ['-F', `number=${String(number)}`],
      cwd,
      (json) => ({
        ok: true,
        detail: mapGraphqlDetail(json, number),
        fetchedAt: toTimestamp(new Date()),
      }),
    );
  }

  async pullRequestDiff(
    repo: string,
    number: number,
    cwd: string,
  ): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
    GithubRepo.parse(repo);
    GithubDetailNumber.parse(number);
    try {
      const { stdout } = await run(
        this.#command,
        ['pr', 'diff', String(number), '--repo', repo, '--color', 'never'],
        {
          cwd,
          timeout: this.#diffTimeoutMs,
          encoding: 'utf8',
          maxBuffer: DIFF_MAX_BYTES,
          env: { ...process.env, GH_PAGER: '', NO_COLOR: '1' },
        },
      );
      return { ok: true, text: stdout };
    } catch (error) {
      const failed = asExecError(error);
      if (failed.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
        return { ok: false, message: 'This pull request is too large to show here' };
      }
      return { ok: false, message: this.#explain(failed) };
    }
  }

  /** Runs one query against `repo`; failures become `{ ok: false }` with a readable message. */
  async #graphql<R>(
    repo: string,
    query: string,
    variables: readonly string[],
    cwd: string,
    map: (json: unknown) => R,
  ): Promise<R | { ok: false; message: string }> {
    const [owner, name] = GithubRepo.parse(repo).split('/');
    const args = [
      'api',
      'graphql',
      '-f',
      `query=${query}`,
      '-f',
      `owner=${owner ?? ''}`,
      '-f',
      `name=${name ?? ''}`,
      ...variables,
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
      return map(parseJson(stdout));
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
