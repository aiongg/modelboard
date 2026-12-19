import type { Account } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { accountChoices, accountLabel, isPicked } from './accounts.ts';

const account = (name: string, active: boolean, identity: string | null = null): Account => ({
  name,
  label: name,
  identity,
  signedIn: true,
  active,
});

describe('accountChoices', () => {
  it('shows the usage of each account once, not again under "Active account"', () => {
    const choices = accountChoices([account('work', true), account('home', false)]);
    expect(choices.map((c) => [c.value, c.showUsage])).toEqual([
      [null, false],
      ['work', true],
      ['home', true],
    ]);
  });

  it('shows the usage under "Active account" when no listed account is active', () => {
    expect(accountChoices([account('home', false)])[0]?.showUsage).toBe(true);
  });
});

describe('logins', () => {
  it('tells apart two accounts signed in to one login by name', () => {
    // The hub's shape: a second config folder signed in to the same email as an older one.
    const hub = [
      account('a', false, 'a@example.test'),
      account('acct-c', false, 'c@example.test'),
      account('b', true, 'C@example.test'),
    ];
    const choices = accountChoices(hub, false);
    expect(choices.map((c) => [c.label, c.detail, c.note])).toEqual([
      ['a@example.test', null, null],
      ['c@example.test', 'acct-c', 'Same login as b'],
      ['C@example.test', 'b', 'Same login as acct-c'],
    ]);
    expect(choices.map((c) => isPicked(c, 'acct-c', hub))).toEqual([false, true, false]);
  });

  it('shows an account whose email is unknown as an unknown login, picked by its name', () => {
    const rows = [account('work', true)];
    expect(accountChoices(rows, false, true)[0]).toMatchObject({
      label: 'Unknown login (work)',
      value: 'work',
    });
    expect(accountLabel(rows, 'work')).toBe('work');
    expect(accountLabel([account('a', true, 'a@example.test')], null)).toBe('a@example.test');
  });

  it('picks by login email once emails are stored, and finds a chat stored by name', () => {
    const m2 = [account('c', true, 'a@example.test'), account('d', false)];
    const choices = accountChoices(m2, false, true);
    expect(choices.map((c) => c.value)).toEqual(['a@example.test', 'd']);
    expect(accountLabel(m2, 'A@example.test')).toBe('a@example.test');
    // A chat on m2 stored by its earlier name shows as picked on the email's row.
    expect(choices.map((c) => isPicked(c, 'c', m2))).toEqual([true, false]);
  });
});
