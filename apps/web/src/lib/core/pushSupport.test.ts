import { expect, it } from 'vitest';
import { pushBlocker } from './pushSupport.ts';

const env = {
  available: true,
  installed: false,
  iosBrowser: false,
  permission: 'default' as const,
};

it('allows a browser that supports push', () => {
  expect(pushBlocker(env)).toBeNull();
});

it('asks iOS users to install the app first', () => {
  expect(pushBlocker({ ...env, iosBrowser: true, available: false })).toMatch(/Add to Home Screen/);
  expect(pushBlocker({ ...env, iosBrowser: true, installed: true })).toBeNull();
});

it('reports unsupported and blocked browsers', () => {
  expect(pushBlocker({ ...env, available: false })).toMatch(/does not support/);
  expect(pushBlocker({ ...env, permission: 'denied' })).toMatch(/blocked/);
});
