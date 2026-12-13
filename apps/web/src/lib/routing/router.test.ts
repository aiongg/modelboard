import { describe, expect, it } from 'vitest';
import { Router, type HistoryHost } from './router.svelte.ts';

const memoryHistory = (start: string): HistoryHost & { path: () => string } => {
  const entries: { path: string; state: unknown }[] = [{ path: start, state: null }];
  let at = 0;
  let pop: () => void = () => undefined;
  const path = () => entries[at]?.path ?? '';
  return {
    path,
    pathname: path,
    state: () => entries[at]?.state,
    push: (next, state) => {
      entries.splice(++at, entries.length, { path: next, state });
    },
    replace: (next, state) => {
      entries[at] = { path: next, state };
    },
    back: (steps) => {
      at -= steps;
      pop();
    },
    onPop: (listener) => {
      pop = listener;
      return () => undefined;
    },
  };
};

describe('Router settings', () => {
  it('remembers the page under settings and leaves for it from any depth', () => {
    const history = memoryHistory('/');
    const router = new Router(history);
    router.navigate('/settings');
    router.navigate('/settings/idle');
    expect(router.under).toBe('/');
    router.back();
    expect(history.path()).toBe('/settings');
    router.navigate('/settings/device');
    router.navigate('/settings/agents', { replace: true });
    router.dismiss('/elsewhere');
    expect(history.path()).toBe('/');
  });

  it('falls back after a deep link', () => {
    const history = memoryHistory('/settings');
    const router = new Router(history);
    router.navigate('/settings/idle');
    router.dismiss('/');
    expect(history.path()).toBe('/');
  });

  it('moves a link from before projects were called projects to its current path', () => {
    const id = '6f1c2a4e-1b2c-4d5e-8f90-123456789abc';
    const history = memoryHistory(`/w/${id}/settings`);
    const router = new Router(history);
    expect(history.path()).toBe(`/p/${id}/settings`);
    expect(router.route).toEqual({ kind: 'settings', projectId: id, section: null });
  });
});

describe('Router query', () => {
  it('keeps the query out of the route and shows it as search', () => {
    const entries = [{ path: '/', state: null as unknown }];
    const host: HistoryHost = {
      pathname: () => (entries.at(-1)?.path ?? '').split('?')[0] ?? '',
      search: () => {
        const query = (entries.at(-1)?.path ?? '').split('?')[1];
        return query === undefined ? '' : `?${query}`;
      },
      state: () => entries.at(-1)?.state,
      push: (path, state) => entries.push({ path, state }),
      replace: (path, state) => entries.splice(-1, 1, { path, state }),
      back: () => undefined,
      onPop: () => () => undefined,
    };
    const router = new Router(host);
    const taskId = '8f0a1c3e-5b7d-4e2f-9a6b-1c2d3e4f5a6b';
    router.navigate(`/t/${taskId}?card=abc`);
    expect(router.route).toEqual({ kind: 'task', taskId });
    expect(router.search).toBe('card=abc');
    router.navigate(`/t/${taskId}`);
    expect(router.search).toBe('');
  });
});
