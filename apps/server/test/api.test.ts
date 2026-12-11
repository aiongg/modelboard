import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp } from './helpers.ts';

let app: Awaited<ReturnType<typeof buildTestApp>>;

beforeEach(async () => {
  app = await buildTestApp();
});
afterEach(async () => {
  await app.close();
});

const boardId = crypto.randomUUID();
const noteId = crypto.randomUUID();

describe('api', () => {
  it('creates a board and note, patches the text and shows it in the snapshot', async () => {
    await request(app.app).post('/api/boards').send({ id: boardId, name: 'Ideas' }).expect(201);
    const created = await request(app.app)
      .post(`/api/boards/${boardId}/notes`)
      .send({ id: noteId, x: 10, y: 20 })
      .expect(201);
    expect(created.body).toMatchObject({ note: { id: noteId, width: 200, color: 'yellow' } });

    await request(app.app).patch(`/api/notes/${noteId}`).send({ text: 'hello' }).expect(200);
    const snapshot = await request(app.app).get(`/api/boards/${boardId}`).expect(200);
    expect(snapshot.body).toMatchObject({
      board: { id: boardId, name: 'Ideas' },
      notes: [{ id: noteId, text: 'hello', x: 10, y: 20 }],
    });
  });

  it('treats a repeated create with the same id as the same request', async () => {
    await request(app.app).post('/api/boards').send({ id: boardId, name: 'Ideas' }).expect(201);
    const second = await request(app.app)
      .post('/api/boards')
      .send({ id: boardId, name: 'Ideas' })
      .expect(200);
    expect(second.body).toMatchObject({ board: { id: boardId } });

    const first = await request(app.app)
      .post(`/api/boards/${boardId}/notes`)
      .send({ id: noteId, x: 1, y: 2 })
      .expect(201);
    const again = await request(app.app)
      .post(`/api/boards/${boardId}/notes`)
      .send({ id: noteId, x: 1, y: 2 })
      .expect(200);
    expect(again.body).toEqual(first.body);
  });

  it('rejects the same note id on another board with 409', async () => {
    const other = crypto.randomUUID();
    await request(app.app).post('/api/boards').send({ id: boardId, name: 'A' }).expect(201);
    await request(app.app).post('/api/boards').send({ id: other, name: 'B' }).expect(201);
    await request(app.app).post(`/api/boards/${boardId}/notes`).send({ id: noteId, x: 0, y: 0 });
    const res = await request(app.app)
      .post(`/api/boards/${other}/notes`)
      .send({ id: noteId, x: 0, y: 0 })
      .expect(409);
    expect(res.body).toMatchObject({ error: { code: 'conflict' } });
  });

  it('returns a validation_failed error body for bad input', async () => {
    const res = await request(app.app).post('/api/boards').send({ id: 'nope' }).expect(400);
    expect(res.body).toMatchObject({ error: { code: 'validation_failed' } });
    expect(Array.isArray((res.body as { error: { details: unknown } }).error.details)).toBe(true);
  });

  it('returns 404 when patching an unknown note', async () => {
    const res = await request(app.app)
      .patch(`/api/notes/${noteId}`)
      .send({ text: 'x' })
      .expect(404);
    expect(res.body).toMatchObject({ error: { code: 'not_found' } });
  });

  it('deletes a note idempotently', async () => {
    await request(app.app).post('/api/boards').send({ id: boardId, name: 'Ideas' });
    await request(app.app).post(`/api/boards/${boardId}/notes`).send({ id: noteId, x: 0, y: 0 });
    await request(app.app).delete(`/api/notes/${noteId}`).expect(204);
    await request(app.app).delete(`/api/notes/${noteId}`).expect(204);
  });
});
