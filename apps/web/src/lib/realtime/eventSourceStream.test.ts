import { SSE_HEARTBEAT_MS, type ProjectEvent, type ProjectId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { createEventSourceStreams, type EventSourceLike } from './eventSourceStream.ts';

class FakeSource implements EventSourceLike {
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  private readonly listeners = new Map<string, ((event: Event) => void)[]>();
  constructor(readonly url: string) {}
  addEventListener(type: string, listener: (event: Event) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  heartbeat() {
    for (const listener of this.listeners.get('heartbeat') ?? []) listener(new Event('heartbeat'));
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.(new Event('open'));
  }
  send(data: string) {
    this.onmessage?.(new MessageEvent('message', { data }));
  }
  fail() {
    this.onerror?.(new Event('error'));
  }
}

const SILENCE_MS = 2.5 * SSE_HEARTBEAT_MS;

const projectId = '6f1c2a4e-1b2c-4d5e-8f90-123456789abc' as ProjectId;

describe('event source streams', () => {
  it('reconnects with backoff after errors, reporting every open, until closed', () => {
    const sources: FakeSource[] = [];
    const allTimers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
    // The silence watchdogs are not retries.
    const retries = () => allTimers.filter((t) => t.ms !== SILENCE_MS);
    let failedConnects = 0;
    const connect = createEventSourceStreams({
      onConnectFailed: () => failedConnects++,
      createSource: (url) => {
        const source = new FakeSource(url);
        sources.push(source);
        return source;
      },
      schedule: (fn, ms) => {
        const timer = { fn, ms, cancelled: false };
        allTimers.push(timer);
        return () => {
          timer.cancelled = true;
        };
      },
    });
    let opens = 0;
    const events: ProjectEvent[] = [];
    const stream = connect(projectId, {
      onOpen: () => opens++,
      onEvent: (e) => events.push(e),
    });

    sources[0]?.open();
    sources[0]?.send('not json');
    sources[0]?.send(JSON.stringify({ type: 'board.item_deleted', itemId: projectId }));
    expect(events).toEqual([{ type: 'board.item_deleted', itemId: projectId }]);

    sources[0]?.fail();
    sources[0]?.fail();
    expect(sources[0]?.closed).toBe(true);
    expect(retries()).toHaveLength(1);
    // Only a connection that never opened may have been refused, e.g. with a 401.
    expect(failedConnects).toBe(0);
    retries()[0]?.fn();
    sources[1]?.fail();
    expect(failedConnects).toBe(1);
    expect(retries()[1]?.ms).toBeGreaterThanOrEqual(retries()[0]?.ms ?? Infinity);
    retries()[1]?.fn();
    sources[2]?.open();
    expect(opens).toBe(2);

    stream.close();
    expect(sources[2]?.closed).toBe(true);
    sources[2]?.fail();
    expect(retries()).toHaveLength(2);
  });

  it('reconnects at once on wake, only while waiting to retry', () => {
    const sources: FakeSource[] = [];
    let wake = (): void => undefined;
    const connect = createEventSourceStreams({
      createSource: (url) => {
        const source = new FakeSource(url);
        sources.push(source);
        return source;
      },
      schedule: () => () => undefined,
      onWake: (fn) => {
        wake = fn;
        return () => undefined;
      },
    });
    connect(projectId, { onOpen: () => undefined, onEvent: () => undefined });

    wake();
    expect(sources).toHaveLength(1);
    sources[0]?.fail();
    wake();
    wake();
    expect(sources).toHaveLength(2);
  });

  const silenceHarness = () => {
    const sources: FakeSource[] = [];
    const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
    let wake = (): void => undefined;
    let time = 0;
    const connect = createEventSourceStreams({
      now: () => time,
      createSource: (url) => {
        const source = new FakeSource(url);
        sources.push(source);
        return source;
      },
      schedule: (fn, ms) => {
        const timer = { fn, ms, cancelled: false };
        timers.push(timer);
        return () => {
          timer.cancelled = true;
        };
      },
      onWake: (fn) => {
        wake = fn;
        return () => undefined;
      },
    });
    connect(projectId, { onOpen: () => undefined, onEvent: () => undefined });
    const live = () => timers.filter((t) => !t.cancelled);
    return {
      sources,
      live,
      wake: () => {
        wake();
      },
      advance: (ms: number) => {
        time += ms;
      },
    };
  };

  it('replaces a stream that is silent for too long, unless heartbeats arrive', () => {
    const { sources, live } = silenceHarness();
    sources[0]?.open();
    // A server that sends no heartbeat events (an earlier release) is not watched.
    expect(live()).toHaveLength(0);

    sources[0]?.heartbeat();
    expect(live()).toHaveLength(1);
    expect(live()[0]?.ms).toBe(SILENCE_MS);
    sources[0]?.send(JSON.stringify({ type: 'board.item_deleted', itemId: projectId }));
    // Each sign of life re-armed the watchdog; only the latest timer is live.
    expect(live()).toHaveLength(1);
    expect(sources).toHaveLength(1);

    live()[0]?.fn();
    expect(sources[0]?.closed).toBe(true);
    expect(sources).toHaveLength(2);
    // The new connection armed its own watchdog.
    expect(live().at(-1)?.ms).toBe(SILENCE_MS);
  });

  it('replaces a stream on wake when it has been silent for too long', () => {
    const { sources, wake, advance } = silenceHarness();
    sources[0]?.open();
    advance(SILENCE_MS + 1);
    wake();
    expect(sources).toHaveLength(1);

    sources[0]?.heartbeat();
    advance(SILENCE_MS - 1);
    wake();
    expect(sources).toHaveLength(1);

    advance(2);
    wake();
    expect(sources[0]?.closed).toBe(true);
    expect(sources).toHaveLength(2);
  });
});
