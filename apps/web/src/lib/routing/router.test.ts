import { describe, expect, it } from 'vitest';
import { Router, type HistoryHost } from './router.svelte.ts';

const memoryHistory = (
  start: string,
): HistoryHost & { path: () => string; index: () => number; length: () => number } => {
  const entries: { path: string; state: unknown }[] = [{ path: start, state: null }];
  let at = 0;
  let pop: () => void = () => undefined;
  const path = () => entries[at]?.path ?? '';
  return {
    path,
    index: () => at,
    length: () => entries.length,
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
    router.navigate('/settings/board');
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

describe('Router hierarchy arrows', () => {
  const task = '/t/8f0a1c3e-5b7d-4e2f-9a6b-1c2d3e4f5a6b';
  const sub = '/t/1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
  const other = '/t/6f1c2a4e-1b2c-4d5e-8f90-123456789abc';

  /** The system back gesture until the first entry, with each page it passes. */
  const walkBack = (history: ReturnType<typeof memoryHistory>, router: Router): string[] => {
    const seen: string[] = [];
    while (history.index() > 0) {
      router.back();
      seen.push(history.path());
    }
    return seen;
  };

  it('goes up and home by going back when that is where the user came from', () => {
    const history = memoryHistory('/');
    const router = new Router(history);
    router.navigate(task);
    router.navigate(sub);
    router.goTo(task);
    expect(history.path()).toBe(task);
    router.goTo('/');
    expect(history.path()).toBe('/');
    expect(history.index()).toBe(0);
    expect(history.length()).toBe(3);
  });

  it('reaches home without a loop from a sub-task opened directly', () => {
    const history = memoryHistory('/');
    const router = new Router(history);
    router.navigate(sub);
    router.goTo(task);
    expect(history.path()).toBe(task);
    for (let round = 0; round < 3; round++) {
      router.navigate(sub);
      router.goTo(task);
    }
    router.goTo('/');
    expect(history.path()).toBe('/');
    expect(history.index()).toBe(0);
    expect(history.length()).toBe(3);
  });

  it('puts a parent not behind it in its place, and goes back past other pages to home', () => {
    const history = memoryHistory('/');
    const router = new Router(history);
    router.navigate(other);
    router.navigate(sub);
    router.goTo(task);
    expect(history.path()).toBe(task);
    expect(history.length()).toBe(3);
    router.goTo('/');
    expect(history.path()).toBe('/');
    expect(history.index()).toBe(0);
  });

  it('goes back past the rail of the parent to the parent itself', () => {
    const history = memoryHistory('/');
    const router = new Router(history);
    router.navigate(task);
    router.navigate(`${task}?rail=`);
    router.navigate(`${task}?rail=task&id=sub`);
    router.navigate(sub);
    router.goTo(task);
    expect(history.path()).toBe(task);
    expect(history.index()).toBe(1);
    router.goTo('/');
    expect(history.index()).toBe(0);
  });

  it('never revisits a sub-task with system back after a deep link to it', () => {
    const history = memoryHistory(sub);
    const router = new Router(history);
    router.goTo(task);
    router.navigate(other);
    router.goTo('/');
    expect(history.path()).toBe('/');
    expect(walkBack(history, router)).toEqual([task]);
    expect(history.length()).toBe(2);
  });
});
