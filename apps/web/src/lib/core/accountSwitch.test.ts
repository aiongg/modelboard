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
  fresh: number,
  handingOff: number,
  already = 0,
  otherMachine = 0,
): AccountSwitchPlan => ({
  switch: ids(switching),
  fresh: ids(fresh),
  handOff: ids(handingOff),
  already: ids(already),
  otherMachine: ids(otherMachine),
});

describe('accountSwitchPreview', () => {
  it('counts the chats that move, the large ones and the handoff', () => {
    expect(accountSwitchPreview(plan(16, 3, 1, 2), 'B')).toBe(
      '20 chats move to B. 3 large ones start fresh with a summary of their chat the next time they run. The main chat writes a handoff first. 2 already on B.',
    );
    expect(accountSwitchPreview(plan(0, 1, 0), 'B')).toBe(
      '1 chat moves to B. 1 large one starts fresh with a summary of its chat the next time it runs.',
    );
    expect(accountSwitchPreview(plan(4, 0, 0), 'B')).toBe('4 chats move to B.');
  });

  it('says when nothing would move', () => {
    expect(accountSwitchPreview(plan(0, 0, 0), 'B')).toBe('No open chats to switch.');
    expect(accountSwitchPreview(plan(0, 0, 0, 4), 'B')).toBe('All 4 open chats are on B already.');
    expect(accountSwitchPreview(plan(0, 0, 0, 1), 'B')).toBe('The open chat is on B already.');
  });

  it('adds the chats on another machine, which it skips', () => {
    expect(accountSwitchPreview(plan(2, 0, 0, 0, 1), 'B')).toBe(
      '2 chats move to B. 1 on another machine, skipped.',
    );
    expect(accountSwitchPreview(plan(0, 0, 0, 2, 1), 'B')).toBe(
      'Nothing to switch. 2 already on B. 1 on another machine, skipped.',
    );
  });
});

describe('accountSwitchNotice', () => {
  it('says what the switch did', () => {
    expect(accountSwitchNotice(plan(16, 3, 1), 'B')).toBe(
      'Moved 20 chats to B. 3 large ones start fresh the next time they run; the main chat hands off first.',
    );
    expect(accountSwitchNotice(plan(0, 1, 0), 'B')).toBe(
      'Moved 1 chat to B. 1 large one starts fresh the next time it runs.',
    );
    expect(accountSwitchNotice(plan(2, 0, 1), 'B')).toBe(
      'Moved 3 chats to B. The main chat hands off first.',
    );
    expect(accountSwitchNotice(plan(2, 0, 0), 'B')).toBe('Moved 2 chats to B.');
    expect(accountSwitchNotice(plan(0, 0, 0), 'B')).toBe('No chats to switch to B.');
  });
});
