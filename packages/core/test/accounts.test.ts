import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClaudeLogins, loginError, loginUrl, parseAuthStatus } from '../src/index.ts';

describe('claude auth status', () => {
  it('keeps only loggedIn, email and plan', () => {
    const out = JSON.stringify({
      loggedIn: true,
      authMethod: 'claude.ai',
      email: 'someone@example.com',
      orgId: 'org',
      subscriptionType: 'max',
    });
    expect(parseAuthStatus(`${out}\n`)).toEqual({
      loggedIn: true,
      email: 'someone@example.com',
      plan: 'max',
    });
  });

  it('reads a signed-out answer and refuses one that is not JSON', () => {
    expect(parseAuthStatus('{"loggedIn": false, "authMethod": "none"}')).toEqual({
      loggedIn: false,
      email: null,
      plan: null,
    });
    expect(parseAuthStatus('command not found')).toBeNull();
  });
});

describe('login output', () => {
  const printed =
    "Opening browser to sign in…\nIf the browser didn't open, visit:\n\x1b[1mhttps://claude.ai/oauth/authorize?code=true&x=1\x1b[0m\nPaste code here if prompted > ";

  it('finds the sign-in URL once its line is complete', () => {
    expect(loginUrl(printed)).toBe('https://claude.ai/oauth/authorize?code=true&x=1');
    expect(loginUrl('visit:\nhttps://claude.ai/oauth/auth')).toBeNull();
  });

  it('reports the last message without the prompt or the code', () => {
    const code = 'abcdefghijklmnopqrstuvwxyz#state';
    expect(
      loginError("Paste code here if prompted > Couldn't log in: That code wasn't accepted.", code),
    ).toBe("Couldn't log in: That code wasn't accepted.");
    expect(loginError(`Bad code ${code.slice(0, 14)}…\n`, code)).toBeNull();
  });
});

/** Stands in for `claude`: what it does depends on the config dir's name. */
const STUB = `#!/bin/sh
[ "$1 $2 $3" = "auth login --claudeai" ] && [ "$BROWSER" = true ] || exit 9
echo start >> "$CLAUDE_CONFIG_DIR.starts"
case "$CLAUDE_CONFIG_DIR" in *nourl) echo 'no network'; exit 1 ;; esac
echo 'If the browser did not open, visit:'
echo "https://claude.ai/oauth/authorize?dir=\${CLAUDE_CONFIG_DIR##*/}"
printf 'Paste code here if prompted > '
read code
case "$CLAUDE_CONFIG_DIR" in *hang) sleep 30 ;; esac
[ "$code" = 'good#state' ] && { echo 'Login successful.'; exit 0; }
echo "Couldn't log in: code $code was not accepted."
echo 'Sign in again to get a new code.'
exit 1
`;

describe('ClaudeLogins', () => {
  let dir: string;
  let logins: ClaudeLogins;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'logins-'));
    writeFileSync(join(dir, 'claude'), STUB);
    chmodSync(join(dir, 'claude'), 0o755);
    logins = new ClaudeLogins(join(dir, 'claude'), { codeTimeoutMs: 300, urlTimeoutMs: 2000 });
  });
  afterEach(() => {
    logins.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const starts = (name: string): number =>
    readFileSync(join(dir, `${name}.starts`), 'utf8')
      .split('\n')
      .filter(Boolean).length;

  it('signs in with the code, one process per account, and keeps the outcome', async () => {
    const [first, again] = await Promise.all([
      logins.start('a', join(dir, 'ok')),
      logins.start('a', join(dir, 'ok')),
    ]);
    expect(first).toMatchObject({
      state: 'waiting',
      url: 'https://claude.ai/oauth/authorize?dir=ok',
    });
    expect(again.url).toBe(first.url);
    expect(starts('ok')).toBe(1);

    const [done, repeated] = await Promise.all([
      logins.submit('a', 'good#state'),
      logins.submit('a', 'good#state'),
    ]);
    expect(done).toMatchObject({ state: 'succeeded', error: null });
    expect(repeated.state).toBe('succeeded');
    expect(logins.current('a')?.state).toBe('succeeded');
  });

  it("fails with the CLI's message, never the code", async () => {
    await logins.start('b', join(dir, 'ok'));
    const code = 'wrong-code-0123456789#state';
    const failed = await logins.submit('b', code);
    expect(failed.state).toBe('failed');
    expect(failed.error).toBe('Sign in again to get a new code.');
    expect(JSON.stringify(failed)).not.toContain('wrong-code');
  });

  it('fails when no URL comes, or the code is not exchanged in time', async () => {
    expect(await logins.start('c', join(dir, 'nourl'))).toMatchObject({
      state: 'failed',
      error: 'The login command printed no sign-in URL',
    });
    await logins.start('d', join(dir, 'hang'));
    expect((await logins.submit('d', 'good#state')).error).toMatch(/did not finish in time/);
  });

  it('cancels: the login is gone and a code finds none', async () => {
    await logins.start('e', join(dir, 'ok'));
    logins.cancel('e');
    expect(logins.current('e')).toBeNull();
    await expect(logins.submit('e', 'good#state')).rejects.toThrow(/not found/);
  });

  it('stops a sign-in that runs too long', async () => {
    const short = new ClaudeLogins(join(dir, 'claude'), { maxMs: 200 });
    try {
      await short.start('f', join(dir, 'ok'));
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(short.current('f')).toMatchObject({ state: 'failed', error: /timed out/ });
    } finally {
      short.close();
    }
  });
});
