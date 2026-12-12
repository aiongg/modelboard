import { apiPaths } from '@modelboard/shared';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestApp } from './helpers.ts';
import { buildTestApp } from './helpers.ts';

let t: TestApp;

beforeEach(async () => {
  t = await buildTestApp();
});
afterEach(async () => {
  await t.close();
});

describe('history api', () => {
  it('answers 503 with a readable message while there is no index', async () => {
    const res = await request(t.app)
      .get(apiPaths.historySearch({ q: 'walrus', mode: 'hybrid' }))
      .expect(503);
    expect(res.body).toEqual({
      error: {
        code: 'unavailable',
        message: 'no history index yet: run `modelboard-history update`',
      },
    });
    await request(t.app).get(apiPaths.historyProjects()).expect(503);
    await request(t.app)
      .get(apiPaths.historyUsage({ since: '2026-11-01' }))
      .expect(503);
  });

  it('rejects malformed ids and queries', async () => {
    await request(t.app).get(apiPaths.historyConversation('not-an-id')).expect(400);
    await request(t.app)
      .get(apiPaths.historyChunks('a1234567', { limit: 500 }))
      .expect(400);
    await request(t.app).get('/api/history/search?q=walrus&mode=fuzzy').expect(400);
    await request(t.app).get('/api/history/search?q=walrus&since=yesterday').expect(400);
    await request(t.app).get('/api/history/usage?since=2026-11-02&until=2026-11-01').expect(400);
  });
});
