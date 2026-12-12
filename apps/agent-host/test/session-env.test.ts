import { afterEach, expect, it, vi } from 'vitest';
import { sessionEnv } from '../src/runtime/claude-agent-sdk-runtime.ts';

afterEach(() => {
  vi.unstubAllEnvs();
});

it("keeps the service's own settings out of an agent's environment", () => {
  vi.stubEnv('DATABASE_PATH', '/live.sqlite');
  vi.stubEnv('DATABASE_URL', 'postgres://user:secret@db.invalid/modelboard');
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('PATH', '/usr/bin');

  const env = sessionEnv(null);

  expect(env).not.toHaveProperty('DATABASE_PATH');
  expect(env).not.toHaveProperty('DATABASE_URL');
  expect(env).not.toHaveProperty('NODE_ENV');
  expect(env['PATH']).toBe('/usr/bin');
  expect(env['MODELBOARD']).toBe('1');
});
