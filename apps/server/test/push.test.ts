/* eslint-disable @typescript-eslint/no-non-null-assertion, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument */
import {
  createDecipheriv,
  createECDH,
  createHmac,
  createPublicKey,
  randomBytes,
  verify,
} from 'node:crypto';
import type { ProjectEvent, Task } from '@modelboard/shared';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Collapser } from '../src/push/collapser.ts';
import { TriggerTracker, triggerReason } from '../src/push/triggers.ts';
import { encryptPayload, vapidAuthorization } from '../src/push/web-push.ts';
import type { TestApp } from './helpers.ts';
import { buildTestApp } from './helpers.ts';

const NOW = Date.parse('2026-01-01T12:00:00.000Z');
const iso = (offsetMs: number): string => new Date(NOW + offsetMs).toISOString();

const task = (patch: Record<string, unknown>): ProjectEvent => ({
  type: 'task.upserted',
  task: { id: 't1', ...patch } as unknown as Task,
});
const ask = (patch: Record<string, unknown>): ProjectEvent =>
  ({
    type: 'ask.upserted',
    ask: {
      id: 'a1',
      taskId: 't1',
      audience: 'owner',
      answer: null,
      escalation: null,
      createdAt: iso(0),
      text: 'Which db?',
      ...patch,
    },
  }) as unknown as ProjectEvent;

describe('TriggerTracker', () => {
  const tracker = () => new TriggerTracker(() => NOW);

  it('triggers once for an ask opened for the owner', () => {
    const t = tracker();
    const first = t.observe(ask({}));
    expect(first).toEqual({ kind: 'ask', taskId: 't1', text: 'Which db?' });
    expect(triggerReason(first!)).toBe('asks: Which db?');
    expect(t.observe(ask({}))).toBeUndefined();
  });

  it('ignores requester asks, answered asks and old asks seen after a restart', () => {
    const t = tracker();
    expect(t.observe(ask({ audience: 'requester' }))).toBeUndefined();
    expect(t.observe(ask({ answer: { optionId: null, text: 'x' } }))).toBeUndefined();
    expect(t.observe(ask({ id: 'a2', createdAt: iso(-3_600_000) }))).toBeUndefined();
  });

  it('triggers for an ask escalated to the owner', () => {
    const t = tracker();
    const escalated = ask({
      createdAt: iso(-3_600_000),
      escalation: { note: 'n', by: 'agent', at: iso(-1000) },
    });
    expect(t.observe(escalated)?.kind).toBe('ask');
  });

  it('triggers when a task becomes stalled, once per stall', () => {
    const t = tracker();
    const stall = { reason: 'no_report', at: iso(-1000), detail: null, resetsAt: null };
    expect(t.observe(task({ stall: null, review: null }))).toBeUndefined();
    const hit = t.observe(task({ stall, review: null }));
    expect(hit).toEqual({ kind: 'stalled', taskId: 't1', reason: 'no_report' });
    expect(triggerReason(hit!)).toBe('stalled: no report');
    expect(t.observe(task({ stall, review: null }))).toBeUndefined();
    // Cleared, then stalled again.
    t.observe(task({ stall: null, review: null }));
    expect(t.observe(task({ stall: { ...stall, at: iso(-500) }, review: null }))?.kind).toBe(
      'stalled',
    );
  });

  it('ignores a stall first seen long after it began', () => {
    const stall = { reason: 'error', at: iso(-3_600_000), detail: null, resetsAt: null };
    expect(tracker().observe(task({ stall, review: null }))).toBeUndefined();
  });

  it('triggers when a task enters review', () => {
    const t = tracker();
    const review = { requestedAt: iso(-10) };
    const hit = t.observe(task({ stall: null, review }));
    expect(hit).toEqual({ kind: 'review', taskId: 't1' });
    expect(triggerReason(hit!)).toBe('wants review');
    expect(t.observe(task({ stall: null, review }))).toBeUndefined();
  });

  it('ignores other events', () => {
    expect(
      tracker().observe({ type: 'board.item_deleted' } as unknown as ProjectEvent),
    ).toBeUndefined();
  });
});

describe('Collapser', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends the first at once and only the latest of the rest after the window', () => {
    const sent: string[] = [];
    const c = new Collapser<string>(60_000, (_k, v) => sent.push(v));
    c.push('t1', 'a');
    c.push('t1', 'b');
    c.push('t1', 'c');
    c.push('t2', 'other');
    expect(sent).toEqual(['a', 'other']);
    vi.advanceTimersByTime(60_000);
    expect(sent).toEqual(['a', 'other', 'c']);
    vi.advanceTimersByTime(60_000);
    c.push('t1', 'd');
    expect(sent.at(-1)).toBe('d');
    c.close();
  });
});

describe('web push encoding', () => {
  const b64 = (b: Buffer) => b.toString('base64url');

  it('encrypts so the subscriber can decrypt it (RFC 8291)', () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const auth = randomBytes(16);
    const body = encryptPayload(Buffer.from('hello push'), b64(ua.getPublicKey()), b64(auth));
    const salt = body.subarray(0, 16);
    expect(body.readUInt32BE(16)).toBe(4096);
    const idlen = body[20]!;
    const asPublic = body.subarray(21, 21 + idlen);
    const cipherText = body.subarray(21 + idlen);
    const hmac = (k: Buffer, d: Buffer) => createHmac('sha256', k).update(d).digest();
    const prk = hmac(auth, ua.computeSecret(asPublic));
    const ikm = hmac(
      prk,
      Buffer.concat([
        Buffer.from('WebPush: info\0'),
        ua.getPublicKey(),
        asPublic,
        Buffer.from([1]),
      ]),
    );
    const prk2 = hmac(salt, ikm);
    const key = hmac(prk2, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
    const nonce = hmac(prk2, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
    const d = createDecipheriv('aes-128-gcm', key, nonce);
    d.setAuthTag(cipherText.subarray(-16));
    const plain = Buffer.concat([d.update(cipherText.subarray(0, -16)), d.final()]);
    expect(plain.toString()).toBe('hello push\x02');
  });

  it('signs a VAPID token the public key verifies', () => {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const keys = { publicKey: b64(ecdh.getPublicKey()), privateKey: b64(ecdh.getPrivateKey()) };
    const header = vapidAuthorization('https://push.example/abc', keys, 'mailto:x@y.invalid', 1000);
    const [, token] = /t=([^,]+), k=(.+)/.exec(header)!;
    const [h, p, sig] = token!.split('.');
    expect(JSON.parse(Buffer.from(p!, 'base64url').toString())).toEqual({
      aud: 'https://push.example',
      exp: 1000 + 12 * 3600,
      sub: 'mailto:x@y.invalid',
    });
    const point = ecdh.getPublicKey();
    const pub = createPublicKey({
      format: 'jwk',
      key: { kty: 'EC', crv: 'P-256', x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) },
    });
    expect(
      verify(
        'sha256',
        Buffer.from(`${h!}.${p!}`),
        { key: pub, dsaEncoding: 'ieee-p1363' },
        Buffer.from(sig!, 'base64url'),
      ),
    ).toBe(true);
  });
});

describe('push routes', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await buildTestApp();
  });
  afterEach(async () => {
    await t.close();
  });

  const sub = {
    endpoint: 'https://push.example/device-1',
    keys: { p256dh: b64Point(), auth: 'c2VjcmV0c2VjcmV0c2Vj' },
  };

  function b64Point(): string {
    const e = createECDH('prime256v1');
    e.generateKeys();
    return e.getPublicKey().toString('base64url');
  }

  it('serves a stable public key and never the private one', async () => {
    const a = await request(t.app).get('/api/push/key').expect(200);
    const b = await request(t.app).get('/api/push/key').expect(200);
    expect(a.body.publicKey).toBe(b.body.publicKey);
    expect(Buffer.from(a.body.publicKey, 'base64url')).toHaveLength(65);
    const keys = await t.repos.push.getVapid();
    expect(JSON.stringify(a.body)).not.toContain(keys!.privateKey);
    const settings = await request(t.app).get('/api/settings').expect(200);
    expect(JSON.stringify(settings.body)).not.toContain(keys!.privateKey);
  });

  it('stores, replaces and removes a subscription per device', async () => {
    await request(t.app).post('/api/push/subscriptions').send(sub).expect(204);
    await request(t.app).post('/api/push/subscriptions').send(sub).expect(204);
    expect(await t.repos.push.list()).toHaveLength(1);
    await request(t.app)
      .delete('/api/push/subscriptions')
      .send({ endpoint: sub.endpoint })
      .expect(204);
    expect(await t.repos.push.list()).toHaveLength(0);
  });

  it('rejects a malformed subscription', async () => {
    await request(t.app)
      .post('/api/push/subscriptions')
      .send({ endpoint: 'http://insecure.example/x', keys: sub.keys })
      .expect(400);
    await request(t.app)
      .post('/api/push/subscriptions')
      .send({ endpoint: sub.endpoint })
      .expect(400);
  });

  it('sends a sample notification to a subscribed device only', async () => {
    await request(t.app).post('/api/push/test').send({ endpoint: sub.endpoint }).expect(404);
    await request(t.app).post('/api/push/subscriptions').send(sub).expect(204);
    await request(t.app).post('/api/push/test').send({ endpoint: sub.endpoint }).expect(204);
    expect(t.pushed).toHaveLength(1);
    expect(t.pushed[0]!.endpoint).toBe(sub.endpoint);
  });
});
