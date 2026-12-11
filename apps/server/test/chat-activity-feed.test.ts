import type { ChatActivitySnapshot } from '@modelboard/shared';
import { pino } from 'pino';
import { expect, it } from 'vitest';
import { ChatActivityFeed } from '../src/http/chat-activity-feed.ts';
import { RealtimeHub } from '../src/http/realtime-hub.ts';

it('retries a failed read while someone listens', async () => {
  let reads = 0;
  const load = () => {
    reads += 1;
    return reads === 1
      ? Promise.reject(new Error('database busy'))
      : Promise.resolve({ chats: [], workspaces: [] });
  };
  const feed = new ChatActivityFeed(new RealtimeHub(), load, pino({ level: 'silent' }), 2);
  const sent: ChatActivitySnapshot[] = [];
  const unsubscribe = feed.subscribe(
    (snapshot) => sent.push(snapshot),
    () => undefined,
  );
  for (let i = 0; i < 100 && sent.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
  expect(sent).toEqual([{ chats: [], workspaces: [] }]);
  expect(reads).toBe(2);
  unsubscribe();
});
