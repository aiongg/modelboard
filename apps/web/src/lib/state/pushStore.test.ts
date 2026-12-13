/* eslint-disable @typescript-eslint/unbound-method */
import type { PushSubscriptionInput } from '@modelboard/shared';
import { expect, it, vi } from 'vitest';
import type { PushDevice, PushGateway } from '../ports/pushGateway.ts';
import { PushStore } from './pushStore.svelte.ts';

const sub: PushSubscriptionInput = {
  endpoint: 'https://push.example/1',
  keys: { p256dh: 'p', auth: 'a' },
};

const setup = (permission: NotificationPermission = 'default') => {
  let current: PushSubscriptionInput | null = null;
  const gateway: PushGateway = {
    publicKey: () => Promise.resolve('key'),
    subscribe: vi.fn(() => Promise.resolve()),
    unsubscribe: vi.fn(() => Promise.resolve()),
    sendTest: vi.fn(() => Promise.resolve()),
  };
  const device: PushDevice = {
    available: true,
    installed: true,
    iosBrowser: false,
    permission: () => permission,
    current: () => Promise.resolve(current),
    subscribe: () => Promise.resolve((current = permission === 'denied' ? null : sub)),
    unsubscribe: () => {
      const endpoint = current?.endpoint ?? null;
      current = null;
      return Promise.resolve(endpoint);
    },
  };
  return { store: new PushStore(gateway, device), gateway };
};

it('enables, tests and disables this device', async () => {
  const { store, gateway } = setup();
  await store.enable();
  expect(store.enabled).toBe(true);
  expect(gateway.subscribe).toHaveBeenCalledWith(sub);
  await store.sendTest();
  expect(gateway.sendTest).toHaveBeenCalledWith(sub.endpoint);
  expect(store.tested).toBe(true);
  await store.disable();
  expect(store.enabled).toBe(false);
  expect(gateway.unsubscribe).toHaveBeenCalledWith(sub.endpoint);
});

it('stays off when the owner refuses permission', async () => {
  const { store, gateway } = setup('denied');
  expect(store.blocker).toMatch(/blocked/);
  await store.enable();
  expect(store.enabled).toBe(false);
  expect(gateway.subscribe).not.toHaveBeenCalled();
});
