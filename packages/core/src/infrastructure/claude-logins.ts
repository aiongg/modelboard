import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { toTimestamp } from '@modelboard/shared';
import type { AccountLogin, LoginState } from '@modelboard/shared';
import { NotFoundError } from '../domain/errors.ts';
import type { AccountLogins } from '../domain/ports.ts';
import { claudeEnv } from './claude-auth.ts';

export interface ClaudeLoginsOptions {
  /** How long the CLI may take to print the sign-in URL. */
  urlTimeoutMs?: number;
  /** How long the CLI may take to exchange the code. */
  codeTimeoutMs?: number;
  /** A sign-in still running this long after it started is stopped. */
  maxMs?: number;
  /** How long a finished sign-in's result stays readable. */
  keepMs?: number;
}

/** Output kept per sign-in, from the end. */
const OUTPUT_MAX = 16_384;
const URL = /https:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&()*+,;=%]+/;
// eslint-disable-next-line no-control-regex -- terminal escape sequences
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const PROMPT = /^.*Paste code here if prompted\s*>\s*/i;

/** The sign-in URL in the CLI's output, from complete lines only. */
export const loginUrl = (output: string): string | null => {
  const done = output.slice(0, output.lastIndexOf('\n') + 1).replace(ANSI, '');
  const match = URL.exec(done);
  return match === null ? null : match[0].replace(/[.,;:!?)\]]+$/, '');
};

/**
 * The CLI's last message, for a failed sign-in. A line holding the code, or a long enough piece
 * of it, is never reported.
 */
export const loginError = (output: string, code: string): string | null => {
  const pieces = code.length >= 12 ? [code, code.slice(0, 12), code.slice(-12)] : [code];
  const lines = output
    .replace(ANSI, '')
    .split(/\r?\n|\r/)
    .map((line) => line.replace(PROMPT, '').trim())
    .filter((line) => line !== '' && !pieces.some((piece) => line.includes(piece)));
  return lines.at(-1)?.slice(0, 300) ?? null;
};

interface Login {
  readonly child: ChildProcess;
  state: LoginState;
  url: string | null;
  error: string | null;
  readonly expiresAt: number;
  output: string;
  /** Resolves when the CLI exits, with its exit code (null: killed). */
  readonly exited: Promise<number | null>;
  /** Settles once the URL is known or the sign-in failed. */
  readonly started: Promise<void>;
  checking: Promise<AccountLogin> | null;
  timers: ReturnType<typeof setTimeout>[];
}

const view = (login: Login): AccountLogin => ({
  state: login.state,
  url: login.url,
  error: login.error,
  expiresAt: toTimestamp(new Date(login.expiresAt)),
});

const isFinal = (state: LoginState): boolean => state === 'succeeded' || state === 'failed';

const delay = (ms: number): Promise<'timeout'> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms, 'timeout').unref();
  });

/**
 * Runs `claude auth login --claudeai` per account with plain pipes, no shell and no terminal: the
 * CLI prints the sign-in URL and reads the code from stdin. `BROWSER=true` keeps it from opening
 * a browser on this machine. The code goes to the CLI's stdin only; it is never logged or kept.
 */
export class ClaudeLogins implements AccountLogins {
  readonly #claudeBin: string;
  readonly #urlTimeoutMs: number;
  readonly #codeTimeoutMs: number;
  readonly #maxMs: number;
  readonly #keepMs: number;
  readonly #logins = new Map<string, Login>();

  constructor(claudeBin: string, options: ClaudeLoginsOptions = {}) {
    this.#claudeBin = claudeBin;
    this.#urlTimeoutMs = options.urlTimeoutMs ?? 30_000;
    this.#codeTimeoutMs = options.codeTimeoutMs ?? 30_000;
    this.#maxMs = options.maxMs ?? 10 * 60_000;
    this.#keepMs = options.keepMs ?? 2 * 60_000;
  }

  current(name: string): AccountLogin | null {
    const login = this.#logins.get(name);
    return login === undefined ? null : view(login);
  }

  async start(name: string, configDir: string): Promise<AccountLogin> {
    const running = this.#logins.get(name);
    if (running !== undefined && !isFinal(running.state)) {
      await running.started;
      return view(running);
    }
    if (running !== undefined) this.#drop(name, running);
    const login = this.#spawn(name, configDir);
    await login.started;
    return view(login);
  }

  async submit(name: string, code: string): Promise<AccountLogin> {
    const login = this.#logins.get(name);
    if (login === undefined) throw new NotFoundError('sign-in', name);
    await login.started;
    if (login.checking !== null) return login.checking;
    if (login.state !== 'waiting') return view(login);
    login.state = 'checking';
    login.checking = this.#check(name, login, code);
    return login.checking;
  }

  cancel(name: string): void {
    const login = this.#logins.get(name);
    if (login !== undefined) this.#drop(name, login);
  }

  /** Stops every sign-in, e.g. when the server shuts down. */
  close(): void {
    for (const [name, login] of this.#logins) this.#drop(name, login);
  }

  #spawn(name: string, configDir: string): Login {
    const child = spawn(this.#claudeBin, ['auth', 'login', '--claudeai'], {
      env: claudeEnv(configDir, { BROWSER: 'true' }),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let unstartable = false;
    const exited = new Promise<number | null>((resolve) => {
      child.once('error', () => {
        unstartable = true;
        resolve(null);
      });
      child.once('exit', (code) => {
        resolve(code);
      });
    });
    // A write after the CLI exited fails with EPIPE; the exit already tells what happened.
    child.stdin?.on('error', () => undefined);
    let urlFound: () => void = () => undefined;
    const login: Login = {
      child,
      state: 'starting',
      url: null,
      error: null,
      expiresAt: Date.now() + this.#maxMs,
      output: '',
      exited,
      started: new Promise<void>((resolve) => {
        urlFound = resolve;
      }),
      checking: null,
      timers: [],
    };
    const read = (chunk: Buffer): void => {
      login.output = (login.output + chunk.toString('utf8')).slice(-OUTPUT_MAX);
      if (login.state !== 'starting') return;
      login.url = loginUrl(login.output);
      if (login.url === null) return;
      login.state = 'waiting';
      urlFound();
    };
    child.stdout?.on('data', read);
    child.stderr?.on('data', read);
    this.#logins.set(name, login);

    const fail = (error: string): void => {
      if (isFinal(login.state)) return;
      login.state = 'failed';
      login.error = error;
      this.#finish(name, login);
      urlFound();
    };
    void exited.then(() => {
      if (unstartable) fail('The claude command could not be run');
      else if (login.state === 'starting') fail('The login command printed no sign-in URL');
      else if (login.state === 'waiting') fail('The login command stopped; start again');
    });
    login.timers.push(
      setTimeout(() => {
        if (login.state === 'starting') fail('The login command printed no sign-in URL');
      }, this.#urlTimeoutMs),
      setTimeout(() => {
        fail('The sign-in timed out; start again');
      }, this.#maxMs),
    );
    for (const timer of login.timers) timer.unref();
    return login;
  }

  async #check(name: string, login: Login, code: string): Promise<AccountLogin> {
    const from = login.output.length;
    login.child.stdin?.end(`${code}\n`);
    const exit = await Promise.race([login.exited, delay(this.#codeTimeoutMs)]);
    if (login.state === 'checking') {
      if (exit === 0) {
        login.state = 'succeeded';
      } else {
        login.state = 'failed';
        login.error =
          exit === 'timeout'
            ? 'The sign-in did not finish in time; start again'
            : (loginError(login.output.slice(from), code) ?? 'Sign-in failed');
      }
      this.#finish(name, login);
    }
    return view(login);
  }

  /** Stops the CLI and keeps the result readable for a while. */
  #finish(name: string, login: Login): void {
    for (const timer of login.timers) clearTimeout(timer);
    login.child.kill();
    const keep = setTimeout(() => {
      if (this.#logins.get(name) === login) this.#logins.delete(name);
    }, this.#keepMs);
    keep.unref();
    login.timers = [keep];
  }

  #drop(name: string, login: Login): void {
    for (const timer of login.timers) clearTimeout(timer);
    login.child.kill();
    if (this.#logins.get(name) === login) this.#logins.delete(name);
  }
}
