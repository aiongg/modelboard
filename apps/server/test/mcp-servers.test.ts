import { randomUUID } from 'node:crypto';
import type { McpServerListResponse } from '@modelboard/shared';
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

const body = (patch: Record<string, unknown> = {}) => ({
  projectId: null,
  name: 'docs',
  transport: 'http',
  url: 'https://mcp.example.test/mcp',
  headers: { Authorization: { secret: 'DOCS_KEY' } },
  auth: 'api_key',
  ...patch,
});

describe('/api/mcp-servers', () => {
  it('stores a server by client id, lists it with the reference intact, and deletes it', async () => {
    const id = randomUUID();
    await request(t.app)
      .put(`/api/secrets/${randomUUID()}`)
      .send({
        projectId: null,
        name: 'DOCS_KEY',
        value: 'top-secret-value',
      })
      .expect(204);
    await request(t.app).put(`/api/mcp-servers/${id}`).send(body()).expect(204);
    await request(t.app).put(`/api/mcp-servers/${id}`).send(body()).expect(204);
    const listed = await request(t.app).get('/api/mcp-servers').expect(200);
    const { servers } = listed.body as McpServerListResponse;
    expect(servers).toHaveLength(1);
    expect(servers[0]).toMatchObject({
      id,
      name: 'docs',
      headers: { Authorization: { secret: 'DOCS_KEY' } },
      enabled: true,
    });
    expect(listed.text).not.toContain('top-secret-value');
    await request(t.app)
      .delete(`/api/mcp-servers/${id}`)
      .set('Content-Type', 'application/json')
      .expect(204);
    const after = await request(t.app).get('/api/mcp-servers').expect(200);
    expect((after.body as McpServerListResponse).servers).toEqual([]);
  });

  it('rejects a transport without its command or url, and a duplicate name', async () => {
    await request(t.app)
      .put(`/api/mcp-servers/${randomUUID()}`)
      .send(body({ transport: 'stdio' }))
      .expect(400);
    await request(t.app)
      .put(`/api/mcp-servers/${randomUUID()}`)
      .send(body({ name: 'modelboard' }))
      .expect(400);
    await request(t.app).put(`/api/mcp-servers/${randomUUID()}`).send(body()).expect(204);
    await request(t.app).put(`/api/mcp-servers/${randomUUID()}`).send(body()).expect(409);
  });
});
