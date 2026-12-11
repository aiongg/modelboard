import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CreatePairingCodeResponse, PairMachineResponse } from '@modelboard/shared';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createAuthRecord, writeAuthFile } from '../src/auth/auth-file.ts';
import type { TestApp } from './helpers.ts';
import { buildTestApp } from './helpers.ts';

let hub: TestApp;
let releaseDir: string;
afterEach(async () => {
  await hub.close();
  rmSync(releaseDir, { recursive: true, force: true });
});

/** A hub running a release with the source archive `archive`. */
const buildHub = async (archive: string | null): Promise<{ session: string }> => {
  const dir = mkdtempSync(join(tmpdir(), 'modelboard-release-'));
  releaseDir = dir;
  const script = join(dir, 'install.sh');
  writeFileSync(script, "#!/bin/sh\nHUB=${MODELBOARD_HUB:-'__MODELBOARD_HUB__'}\n");
  let sourceArchive: string | null = null;
  if (archive !== null) {
    sourceArchive = join(dir, 'source.tar.gz');
    writeFileSync(sourceArchive, archive);
  }
  hub = await buildTestApp('password', undefined, undefined, {}, { script, sourceArchive });
  await writeAuthFile(hub.authFile, await createAuthRecord('correct horse'));
  const res = await request(hub.app)
    .post('/api/auth/login')
    .send({ password: 'correct horse' })
    .expect(204);
  return { session: (res.headers['set-cookie']?.[0] ?? '').split(';')[0] ?? '' };
};

const newCode = async (session: string): Promise<string> =>
  (
    (await request(hub.app).post('/api/pairing-codes').set('Cookie', session).send({}).expect(201))
      .body as CreatePairingCodeResponse
  ).code;

describe('install', () => {
  it('serves the installer with the address the hub was reached at', async () => {
    await buildHub(null);
    const res = await request(hub.app)
      .get('/api/link/install.sh')
      .set('Host', 'board.example:8443')
      .set('X-Forwarded-Proto', 'https')
      .expect(200);
    // supertest connects from loopback, which counts as the reverse proxy.
    expect(res.text).toContain("HUB=${MODELBOARD_HUB:-'https://board.example:8443'}");
    // A Host header that could break out of the quotes leaves the placeholder.
    const odd = await request(hub.app).get('/api/link/install.sh').set('Host', "x'y").expect(200);
    expect(odd.text).toContain('__MODELBOARD_HUB__');
  });

  it('hands out the release source for a pairing code, without using it, or a credential', async () => {
    const { session } = await buildHub('the source');
    await request(hub.app).get('/api/link/source.tar.gz').expect(401);
    await request(hub.app)
      .get('/api/link/source.tar.gz')
      .set('X-Modelboard-Pairing-Code', 'AAAA-BBBB-CCCC')
      .expect(401);

    const code = await newCode(session);
    const byCode = await request(hub.app)
      .get('/api/link/source.tar.gz')
      .set('X-Modelboard-Pairing-Code', code.toLowerCase())
      .buffer(true)
      .parse((res, done) => {
        let body = '';
        res.on('data', (chunk: Buffer) => (body += chunk.toString()));
        res.on('end', () => {
          done(null, body);
        });
      })
      .expect(200);
    expect(byCode.body).toBe('the source');

    // The code still pairs; then the machine's credential opens the archive and the code does not.
    const paired = await request(hub.app)
      .post('/api/link/pair')
      .send({ code, name: 'Mac' })
      .expect(201);
    const { credential } = paired.body as PairMachineResponse;
    await request(hub.app)
      .get('/api/link/source.tar.gz')
      .set('Authorization', `Bearer ${credential}`)
      .expect(200);
    await request(hub.app)
      .get('/api/link/source.tar.gz')
      .set('X-Modelboard-Pairing-Code', code)
      .expect(401);
  });

  it('throttles wrong codes per client, never a paired machine', async () => {
    const { session } = await buildHub('the source');
    const { credential } = (
      await request(hub.app)
        .post('/api/link/pair')
        .send({ code: await newCode(session), name: 'Mac' })
        .expect(201)
    ).body as PairMachineResponse;
    // supertest connects from loopback, so the hub takes the address its proxy reports.
    const guess = (from: string) =>
      request(hub.app)
        .post('/api/link/pair')
        .set('X-Forwarded-For', from)
        .send({ code: 'AAAA-BBBB-CCCC', name: 'X' });
    for (let i = 0; i < 3; i++) await guess('203.0.113.9').expect(401);
    await guess('203.0.113.9').expect(429);
    // The same client by another address in its IPv6 /64 is one client.
    for (let i = 0; i < 3; i++) await guess('2001:db8:1:2::5').expect(401);
    await guess('2001:db8:1:2:ffff::1').expect(429);

    await request(hub.app)
      .get('/api/link/source.tar.gz')
      .set('Authorization', `Bearer ${credential}`)
      .expect(200);
    await request(hub.app)
      .post('/api/link/pair')
      .set('X-Forwarded-For', '198.51.100.7')
      .send({ code: await newCode(session), name: 'Pi' })
      .expect(201);

    // Many clients together meet a backstop; a machine's credential still opens the source.
    for (let i = 10; i < 40; i++) await guess(`192.0.2.${i}`);
    await guess('192.0.2.200').expect(429);
    await request(hub.app)
      .get('/api/link/source.tar.gz')
      .set('Authorization', `Bearer ${credential}`)
      .expect(200);
  });

  it('has no release to hand out when it runs from a checkout', async () => {
    const { session } = await buildHub(null);
    await request(hub.app)
      .get('/api/link/source.tar.gz')
      .set('X-Modelboard-Pairing-Code', await newCode(session))
      .expect(404);
  });
});
