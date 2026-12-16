import { expect, it } from 'vitest';
import {
  currentAccountMark,
  currentAccountName,
  machineCurrentAccounts,
  markedAccountName,
} from './currentAccount.ts';

it('names the default account, else the active one', () => {
  const accounts = [
    { name: 'a', identity: 'a@example.test', active: false },
    { name: 'b', identity: null, active: true },
  ];
  expect(currentAccountName({ defaultAccount: 'a' }, accounts)).toBe('a');
  expect(currentAccountName({ defaultAccount: 'A@example.test' }, accounts)).toBe('a');
  expect(currentAccountName({ defaultAccount: null }, accounts)).toBe('b');
  expect(currentAccountName({ defaultAccount: null }, [])).toBeNull();
});

it('marks the current account as automatic when the choice is', () => {
  expect(currentAccountMark({ autoAccount: true })).toBe('current · automatic');
  expect(currentAccountMark({ autoAccount: false })).toBe('current');
});

it('lists the automatic account of each held machine, only while the choice is automatic', () => {
  const settings = { autoAccount: true, machineAccounts: { m2: 'a@example.test' } };
  expect(machineCurrentAccounts(settings, ['m2', 'm3'])).toEqual([
    { machine: 'm2', ref: 'a@example.test' },
  ]);
  expect(machineCurrentAccounts({ ...settings, autoAccount: false }, ['m2'])).toEqual([]);
});

it('adds the marks of the current accounts that share a title', () => {
  const currents = [
    { title: 'a@example.test', mark: 'current · automatic', where: 'This computer' },
    { title: 'a@example.test', mark: 'current · automatic', where: 'm2' },
    { title: 'b@example.test', mark: 'current · automatic', where: 'm3' },
  ];
  expect(markedAccountName('a@example.test', currents)).toBe(
    'a@example.test · current · automatic on This computer · current · automatic on m2',
  );
  expect(markedAccountName('c@example.test', currents)).toBe('c@example.test');
  expect(
    markedAccountName('a@example.test', [
      { title: 'a@example.test', mark: 'current', where: null },
    ]),
  ).toBe('a@example.test · current');
});
