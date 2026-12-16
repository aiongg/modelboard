import type { AccountSwitchPlan, AgentId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { accountSwitchNotice, accountSwitchPreview } from './accountSwitch.ts';

const ids = (n: number): AgentId[] =>
  Array.from(
    { length: n },
    (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` as AgentId,
  );

const plan = (
  switching: number,
  handingOff: number,
  already = 0,
  otherMachine = 0,
): AccountSwitchPlan => ({
  switch: ids(switching),
  handOff: ids(handingOff),
  already: ids(already),
  otherMachine: ids(otherMachine),
});

describe('accountSwitchPreview', () => {
  it('counts the chats that move and names those already on the account', () => {
    expect(accountSwitchPreview(plan(6, 3, 2), 'B')).toBe(
      '9 open chats: 6 switch at their next pause, 3 hand off. 2 already on B.',
    );
    expect(accountSwitchPreview(plan(1, 0), 'B')).toBe('1 open chat switches at its next pause.');
    expect(accountSwitchPreview(plan(0, 2), 'B')).toBe('2 open chats hand off.');
  });

  it('says when nothing would move', () => {
    expect(accountSwitchPreview(plan(0, 0), 'B')).toBe('No open chats to switch.');
    expect(accountSwitchPreview(plan(0, 0, 4), 'B')).toBe('All 4 open chats are on B already.');
    expect(accountSwitchPreview(plan(0, 0, 1), 'B')).toBe('The open chat is on B already.');
  });

  it('adds the chats on another machine, which it skips', () => {
    expect(accountSwitchPreview(plan(2, 1, 0, 1), 'B')).toBe(
      '3 open chats: 2 switch at their next pause, 1 hands off. 1 on another machine, skipped.',
    );
    expect(accountSwitchPreview(plan(0, 0, 2, 1), 'B')).toBe(
      'Nothing to switch. 2 already on B. 1 on another machine, skipped.',
    );
  });
});

describe('accountSwitchNotice', () => {
  it('says what the switch did', () => {
    expect(accountSwitchNotice(plan(6, 3), 'B')).toBe(
      'Switching 9 chats to B: 6 at their next pause, 3 hand off.',
    );
    expect(accountSwitchNotice(plan(1, 0), 'B')).toBe('Switching 1 chat to B at its next pause.');
    expect(accountSwitchNotice(plan(0, 2), 'B')).toBe('2 chats hand off to B.');
  });
});
