import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'mb_session';
export const SESSION_MAX_AGE_MS = 30 * 24 * 3600 * 1000;

const sign = (secret: string, issued: number, nonce: string): string =>
  createHmac('sha256', Buffer.from(secret, 'hex')).update(`${issued}.${nonce}`).digest('hex');

/**
 * Sessions are stateless (`issued.nonce.mac`), so restarting the server signs nobody out;
 * rotating the secret signs everybody out.
 */
export const issueSession = (secret: string, now: number): string => {
  const nonce = randomBytes(12).toString('hex');
  return `${now}.${nonce}.${sign(secret, now, nonce)}`;
};

export const verifySession = (token: string, secret: string, now: number): boolean => {
  const [issuedText, nonce, mac, ...rest] = token.split('.');
  if (!issuedText || !nonce || !mac || rest.length > 0) return false;
  const issued = Number(issuedText);
  const age = now - issued;
  if (!Number.isFinite(age) || age < 0 || age > SESSION_MAX_AGE_MS) return false;
  const want = Buffer.from(sign(secret, issued, nonce), 'hex');
  const got = Buffer.from(mac, 'hex');
  return want.length === got.length && timingSafeEqual(want, got);
};

export const readCookie = (header: string | undefined, name: string): string | null => {
  for (const part of (header ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
};

export const sessionCookie = (token: string, secure: boolean): string =>
  `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${SESSION_MAX_AGE_MS / 1000}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;

export const clearedSessionCookie = (secure: boolean): string =>
  `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
