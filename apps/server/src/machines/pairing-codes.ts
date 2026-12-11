import { randomInt } from 'node:crypto';
import { PAIRING_CODE_TTL_MS } from '@modelboard/shared';

/** Crockford's base32: no I, L, O or U, so a code survives being read aloud or retyped. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 12;
/** Codes nobody used yet; making more drops the oldest. */
const MAX_OPEN = 20;

/** Typed I, L and O are read as the digits they look like. */
const canonical = (code: string): string => code.replace(/[IL]/g, '1').replace(/O/g, '0');

/**
 * One-time pairing codes, in memory only. A code is valid for ten minutes and pairs one
 * machine; `take` uses it up whether or not the pairing then succeeds.
 */
export class PairingCodes {
  #open = new Map<string, number>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly ttlMs = PAIRING_CODE_TTL_MS,
  ) {}

  create(): { code: string; expiresAt: Date } {
    const now = this.now();
    for (const [code, expires] of this.#open) if (expires <= now) this.#open.delete(code);
    while (this.#open.size >= MAX_OPEN) {
      const oldest = this.#open.keys().next().value;
      if (oldest === undefined) break;
      this.#open.delete(oldest);
    }
    let code = '';
    for (let i = 0; i < LENGTH; i++) code += ALPHABET.charAt(randomInt(ALPHABET.length));
    const expiresAt = now + this.ttlMs;
    this.#open.set(code, expiresAt);
    return { code: code.match(/.{4}/g)?.join('-') ?? code, expiresAt: new Date(expiresAt) };
  }

  /** Whether `code` would pair a machine now, without using it up. */
  isOpen(code: string): boolean {
    const expires = this.#open.get(canonical(code));
    return expires !== undefined && expires > this.now();
  }

  /** `code` as `PairingCode` normalizes it: no dashes or spaces, upper case. */
  take(code: string): boolean {
    const key = canonical(code);
    const expires = this.#open.get(key);
    if (expires === undefined) return false;
    this.#open.delete(key);
    return expires > this.now();
  }
}
