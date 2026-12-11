import type { Account } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { retentionWarnings } from './retention.ts';

const work = { name: 'work', label: 'Work' } as Account;

describe('retentionWarnings', () => {
  it('warns for short retention and unpersisted dirs only', () => {
    const out = retentionWarnings(
      [
        { account: null, days: 30, persisted: true },
        { account: 'work', days: 365, persisted: true },
        { account: 'other', days: 365, persisted: false },
        { account: 'work', days: 90, persisted: true },
      ],
      [work],
    );
    expect(out.map((w) => [w.label, w.days])).toEqual([
      ['Default account', 30],
      ['other', 365],
    ]);
  });

  it('uses the account label', () => {
    const [w] = retentionWarnings([{ account: 'work', days: 7, persisted: true }], [work]);
    expect(w?.label).toBe('Work');
  });

  it('names the machine', () => {
    const [w] = retentionWarnings([{ account: null, days: 7, persisted: true }], [], 'Mac');
    expect(w).toMatchObject({ machine: 'Mac', label: 'Mac, Default account' });
  });
});
