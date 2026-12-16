import type { ManagedAccount } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { accountGroups, labelFor, type InstanceAccounts } from './accountGroups.ts';

const account = (name: string, extra: Partial<ManagedAccount> = {}): ManagedAccount => ({
  name,
  email: null,
  plan: null,
  signedIn: true,
  active: false,
  login: null,
  ...extra,
});

const answered = (accounts: ManagedAccount[]): InstanceAccounts => ({
  accounts,
  loading: false,
  error: null,
});

describe('accountGroups', () => {
  it("marks a held machine's default as automatic only with an automatic account set", () => {
    const answers = new Map<string | null, InstanceAccounts>([
      ['m2', answered([account('a', { email: 'a@example.test' }), account('b', { active: true })])],
    ]);
    const group = (autoAccount: boolean, defaultAccount: string | null, held = true) =>
      accountGroups({
        instances: [{ machine: 'm2', name: 'm2', online: true, held }],
        answers,
        settings: () => ({ autoAccount, defaultAccount, accountLabels: {} }),
      })[0];
    const auto = group(true, 'A@example.test');
    expect(auto?.automaticDefault).toBe(true);
    expect(auto?.rows?.map((r) => r.isDefault)).toEqual([true, false]);
    expect(group(true, null)?.automaticDefault).toBe(false);
    expect(group(false, null)?.automaticDefault).toBe(false);
    expect(group(true, 'a', false)?.automaticDefault).toBe(false);
  });

  const instances = [
    { machine: null, name: 'This computer', online: true },
    { machine: 'laptop', name: 'Laptop', online: false },
    { machine: 'desk', name: 'Desk', online: true },
  ];

  it('gives every instance its own group from its own answer, in order', () => {
    const answers = new Map<string | null, InstanceAccounts>([
      [null, answered([account('a', { active: true }), account('b')])],
      // Offline, with the rows it gave before.
      ['laptop', { ...answered([account('a', { signedIn: false })]), error: 'offline' }],
    ]);
    const groups = accountGroups({
      instances,
      answers,
      settings: (machine) =>
        machine === null
          ? { defaultAccount: null, accountLabels: { b: 'Work' } }
          : { defaultAccount: 'a', accountLabels: {} },
    });

    expect(groups.map((g) => g.machineName)).toEqual(['This computer', 'Laptop', 'Desk']);
    const [here, laptop, desk] = groups;
    expect(here?.rows?.map((r) => [r.title, r.isDefault])).toEqual([
      ['a', true],
      ['Work', false],
    ]);
    expect(here?.followsActive).toBe(true);
    expect(laptop?.rows?.map((r) => [r.name, r.signedIn, r.isDefault])).toEqual([
      ['a', false, true],
    ]);
    expect(laptop?.error).toBe('offline');
    // Not answered yet: no rows rather than an empty list.
    expect(desk?.rows).toBeNull();
  });

  it('notes a default account that the instance does not list', () => {
    const [group] = accountGroups({
      instances: [{ machine: null, name: 'Here', online: true }],
      answers: new Map([[null, answered([account('a', { active: true })])]]),
      settings: () => ({ defaultAccount: 'gone', accountLabels: {} }),
    });
    expect(group?.missingDefault).toBe('gone');
    expect(group?.rows?.some((r) => r.isDefault)).toBe(false);
  });
});

describe('labelFor', () => {
  it('drops a blank label or one equal to the name', () => {
    expect(labelFor('a', '  ')).toBeNull();
    expect(labelFor('a', 'a')).toBeNull();
    expect(labelFor('a', ' Work ')).toBe('Work');
  });
});
