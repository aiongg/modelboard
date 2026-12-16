import { describe, expect, it } from 'vitest';
import { accountLabelOf, accountRefOf, resolveAccountRef, sameAccount } from './account-ref.ts';
import { AccountRef } from './agent.ts';

const A = { name: 'a', identity: 'one@example.test' };
const B = { name: 'b', identity: 'two@example.test' };
const C = { name: 'c', identity: null };
const hub = [A, B, C];
// The same logins on another machine, under other names.
const laptop = [
  { name: 'work', identity: 'two@example.test' },
  { name: 'home', identity: 'One@Example.test' },
];

describe('account references', () => {
  it('accepts names and emails', () => {
    expect(AccountRef.safeParse('claude-b').success).toBe(true);
    expect(AccountRef.safeParse('a+b@example.test').success).toBe(true);
    expect(AccountRef.safeParse('a b@example.test').success).toBe(false);
    expect(AccountRef.safeParse('@').success).toBe(false);
  });

  it("resolves a login to each machine's own account", () => {
    expect(resolveAccountRef(hub, 'ONE@example.test')).toBe('a');
    expect(resolveAccountRef(laptop, 'one@example.test')).toBe('home');
    expect(resolveAccountRef(hub, 'two@example.test')).toBe('b');
    expect(resolveAccountRef(laptop, 'two@example.test')).toBe('work');
  });

  it('resolves a stored name to the account of that name', () => {
    expect(resolveAccountRef(hub, 'c')).toBe('c');
    expect(resolveAccountRef(hub, 'work')).toBeNull();
    expect(resolveAccountRef(hub, 'three@example.test')).toBeNull();
  });

  it('compares by login', () => {
    expect(sameAccount(hub, 'a', 'one@example.test')).toBe(true);
    expect(sameAccount(hub, 'a', 'b')).toBe(false);
    expect(sameAccount(hub, 'c', 'c')).toBe(true);
    expect(sameAccount(hub, 'c', null)).toBe(false);
    expect(sameAccount(hub, null, null)).toBe(true);
    // Without the machine's accounts only equal references match.
    expect(sameAccount([], 'a', 'one@example.test')).toBe(false);
    expect(sameAccount([], 'One@example.test', 'one@example.test')).toBe(true);
  });

  it('stores the email once emails are stored, else the name', () => {
    expect(accountRefOf(A, false)).toBe('a');
    expect(accountRefOf(A, true)).toBe('one@example.test');
    expect(accountRefOf(C, true)).toBe('c');
  });

  it('finds a label kept by email or by name', () => {
    expect(accountLabelOf({ 'ONE@example.test': 'Work' }, A)).toBe('Work');
    expect(accountLabelOf({ b: 'Home' }, B)).toBe('Home');
    expect(accountLabelOf({ a: 'Old' }, B)).toBeUndefined();
  });
});
