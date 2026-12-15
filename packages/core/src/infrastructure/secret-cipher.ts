import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { SecretCipher } from '../domain/ports.ts';
import type { SecretKeyRing } from './secret-key-file.ts';

const TAG_BYTES = 16;
const NONCE_BYTES = 12;

/**
 * AES-256-GCM. The envelope is `v1.<keyId>.<nonce>.<ciphertext||tag>` (base64url). The AAD binds a
 * ciphertext to its row, so a stored value moved to another row does not decrypt.
 */
export class AesGcmSecretCipher implements SecretCipher {
  readonly keyId: string;

  constructor(private readonly ring: SecretKeyRing) {
    this.keyId = ring.current.id;
  }

  encrypt(plaintext: string, aad: string): string {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.ring.current.key, nonce);
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const body = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    return `v1.${this.keyId}.${nonce.toString('base64url')}.${body.toString('base64url')}`;
  }

  decrypt(envelope: string, aad: string): string {
    const parts = envelope.split('.');
    const [version, keyId, nonceText, bodyText] = parts;
    if (parts.length !== 4 || version !== 'v1' || !keyId || !nonceText || !bodyText) {
      throw new Error('could not decrypt secret');
    }
    const key = this.ring.all.get(keyId);
    if (!key) throw new Error('secret was encrypted with an unknown key');
    try {
      const nonce = Buffer.from(nonceText, 'base64url');
      const body = Buffer.from(bodyText, 'base64url');
      if (nonce.length !== NONCE_BYTES || body.length < TAG_BYTES) throw new Error('shape');
      const decipher = createDecipheriv('aes-256-gcm', key, nonce);
      decipher.setAAD(Buffer.from(aad, 'utf8'));
      decipher.setAuthTag(body.subarray(body.length - TAG_BYTES));
      return Buffer.concat([
        decipher.update(body.subarray(0, body.length - TAG_BYTES)),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new Error('could not decrypt secret');
    }
  }
}
