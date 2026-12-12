import type { WorkspaceEvent, WorkspaceId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { createEventSourceStreams, type EventSourceLike } from './eventSourceStream.ts';

class FakeSource implements EventSourceLike {
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  constructor(readonly url: string) {}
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

const workspaceId = '6f1c2a4e-1b2c-4d5e-8f90-123456789abc' as WorkspaceId;

describe('event source streams', () => {
  it('reconnects with backoff after errors, reporting every open, until closed', () => {
    const sources: FakeSource[] = [];
    const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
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
        timers.push(timer);
        return () => {
          timer.cancelled = true;
        };
      },
    });
    let opens = 0;
    const events: WorkspaceEvent[] = [];
    const stream = connect(workspaceId, {
      onOpen: () => opens++,
      onEvent: (e) => events.push(e),
    });

    sources[0]?.open();
    sources[0]?.send('not json');
    sources[0]?.send(JSON.stringify({ type: 'board.item_deleted', itemId: workspaceId }));
    expect(events).toEqual([{ type: 'board.item_deleted', itemId: workspaceId }]);

    sources[0]?.fail();
    sources[0]?.fail();
    expect(sources[0]?.closed).toBe(true);
    expect(timers).toHaveLength(1);
    // Only a connection that never opened may have been refused, e.g. with a 401.
    expect(failedConnects).toBe(0);
    timers[0]?.fn();
    sources[1]?.fail();
    expect(failedConnects).toBe(1);
    expect(timers[1]?.ms).toBeGreaterThanOrEqual(timers[0]?.ms ?? Infinity);
    timers[1]?.fn();
    sources[2]?.open();
    expect(opens).toBe(2);

    stream.close();
    expect(sources[2]?.closed).toBe(true);
    sources[2]?.fail();
    expect(timers).toHaveLength(2);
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
    connect(workspaceId, { onOpen: () => undefined, onEvent: () => undefined });

    wake();
    expect(sources).toHaveLength(1);
    sources[0]?.fail();
    wake();
    wake();
    expect(sources).toHaveLength(2);
  });
});
