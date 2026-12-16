import type { Account } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { accountChoices, accountLabel, isPicked, withMissingLogins } from './accounts.ts';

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

describe('logins across machines', () => {
  const hub = [account('a', true, 'a@example.test'), account('acct-c', false, 'c@example.test')];

  it("lists a login once, under the machine's own account name", () => {
    const m2 = [account('c', true, 'A@example.test')];
    const rows = withMissingLogins('m2', m2, [{ machine: null, accounts: hub }], 'm2');
    const choices = accountChoices(rows, false);
    expect(choices.filter((c) => c.label.toLowerCase() === 'a@example.test')).toHaveLength(1);
    // Picking it names m2's account, not the hub's.
    expect(choices[0]).toMatchObject({ value: 'c', unavailable: false });
  });

  it('shows a login the machine lacks as unavailable, naming the machine', () => {
    const m2 = [account('c', true, 'a@example.test')];
    const choices = accountChoices(
      withMissingLogins('m2', m2, [{ machine: null, accounts: hub }], 'm2'),
      false,
    );
    expect(choices.map((c) => [c.label, c.unavailable, c.note])).toEqual([
      ['a@example.test', false, null],
      ['c@example.test', true, 'Not signed in on m2'],
    ]);
  });

  it('matches by account UUID before the email', () => {
    const m2 = [account('c', true, 'new@example.test')];
    const uuid = (_m: string | null, name: string) => (name === 'a' || name === 'c' ? 'u1' : null);
    const rows = withMissingLogins('m2', m2, [{ machine: null, accounts: hub }], 'm2', uuid);
    expect(rows.map((r) => r.name)).toEqual(['c', 'acct-c']);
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
