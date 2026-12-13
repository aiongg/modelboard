import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  randomBytes,
  sign,
} from 'node:crypto';
import type { VapidKeys } from '@modelboard/core';

/** Web Push (RFC 8030) with VAPID (RFC 8292) and aes128gcm content coding (RFC 8188, RFC 8291), on node:crypto only. */

const RECORD_SIZE = 4096;
/** A push service accepts at most 4096 bytes of body: header 86, tag 16, one padding byte. */
export const MAX_PLAINTEXT = RECORD_SIZE - 86 - 16 - 1;

const hmac = (key: Buffer, data: Buffer): Buffer => createHmac('sha256', key).update(data).digest();

/** HKDF-SHA256 with a single output block (at most 32 bytes). */
const hkdf = (salt: Buffer, ikm: Buffer, info: Buffer, length: number): Buffer =>
  hmac(hmac(salt, ikm), Buffer.concat([info, Buffer.from([1])])).subarray(0, length);

export interface EncryptOptions {
  /** For tests: a fixed salt and sender key pair. */
  salt?: Buffer;
  senderKey?: { publicKey: Buffer; privateKey: Buffer };
}

/** The request body for one push message to a subscription whose keys are base64url. */
export const encryptPayload = (
  plaintext: Buffer,
  p256dh: string,
  authSecret: string,
  options: EncryptOptions = {},
): Buffer => {
  if (plaintext.length > MAX_PLAINTEXT) throw new Error('Push payload too large');
  const uaPublic = Buffer.from(p256dh, 'base64url');
  const auth = Buffer.from(authSecret, 'base64url');
  const salt = options.salt ?? randomBytes(16);
  const ecdh = createECDH('prime256v1');
  if (options.senderKey) ecdh.setPrivateKey(options.senderKey.privateKey);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(uaPublic);
  const ikm = hkdf(
    auth,
    secret,
    Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]),
    32,
  );
  const key = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  // 0x02 marks the last record.
  const body = Buffer.concat([
    cipher.update(Buffer.concat([plaintext, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(21 + asPublic.length);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header[20] = asPublic.length;
  asPublic.copy(header, 21);
  return Buffer.concat([header, body]);
};

/** A VAPID `Authorization` header value for a push service at `endpoint`. `subject` is a contact URL. */
export const vapidAuthorization = (
  endpoint: string,
  keys: VapidKeys,
  subject: string,
  nowSeconds: number,
): string => {
  const audience = new URL(endpoint).origin;
  const encode = (value: object): string =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode({
    aud: audience,
    exp: nowSeconds + 12 * 3600,
    sub: subject,
  })}`;
  const point = Buffer.from(keys.publicKey, 'base64url');
  const privateKey = createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: keys.privateKey,
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33, 65).toString('base64url'),
    },
  });
  const signature = sign('sha256', Buffer.from(input), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');
  return `vapid t=${input}.${signature}, k=${keys.publicKey}`;
};

export type PushResult = 'sent' | 'gone' | 'failed';

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Sends one message; `gone` means the push service dropped the subscription (404 or 410). */
export type PushSender = (target: PushTarget, payload: string) => Promise<PushResult>;

export const makeWebPushSender =
  (loadKeys: () => Promise<VapidKeys>, subject: string): PushSender =>
  async (target, payload) => {
    const keys = await loadKeys();
    const response = await fetch(target.endpoint, {
      method: 'POST',
      headers: {
        Authorization: vapidAuthorization(
          target.endpoint,
          keys,
          subject,
          Math.floor(Date.now() / 1000),
        ),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '3600',
        Urgency: 'high',
      },
      body: new Uint8Array(encryptPayload(Buffer.from(payload), target.p256dh, target.auth)),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 404 || response.status === 410) return 'gone';
    return response.ok ? 'sent' : 'failed';
  };
