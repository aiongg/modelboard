import { afterEach, expect, it, vi } from 'vitest';
import { AppUpdate } from './appUpdate.ts';

afterEach(() => {
  vi.useRealTimers();
});

it('reloads for a newer build only once nothing would be lost', async () => {
  vi.useFakeTimers();
  let served = 'a.js';
  let busy = true;
  const reload = vi.fn();
  const update = new AppUpdate({
    loaded: 'a.js',
    served: () => Promise.resolve(served),
    busy: () => busy,
    reload,
  });

  await update.check();
  served = 'b.js';
  await update.check();
  expect(reload).not.toHaveBeenCalled();

  busy = false;
  await vi.runAllTimersAsync();
  expect(reload).toHaveBeenCalledOnce();
});
