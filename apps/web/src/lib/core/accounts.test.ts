import type { Account } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { accountChoices } from './accounts.ts';

const account = (name: string, active: boolean): Account => ({
  name,
  label: name,
  identity: null,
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
