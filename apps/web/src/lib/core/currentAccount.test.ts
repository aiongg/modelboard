import { expect, it } from 'vitest';
import { currentAccountMark, currentAccountName } from './currentAccount.ts';

it('names the default account, else the active one', () => {
  const accounts = [
    { name: 'a', active: false },
    { name: 'b', active: true },
  ];
  expect(currentAccountName({ defaultAccount: 'a' }, accounts)).toBe('a');
  expect(currentAccountName({ defaultAccount: null }, accounts)).toBe('b');
  expect(currentAccountName({ defaultAccount: null }, [])).toBeNull();
});

it('marks the current account as automatic when the choice is', () => {
  expect(currentAccountMark({ autoAccount: true })).toBe('current · automatic');
  expect(currentAccountMark({ autoAccount: false })).toBe('current');
});
