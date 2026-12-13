import { describe, expect, it } from 'vitest';
import type { AgentId, ItemId } from '@modelboard/shared';
import { popRail, pushRail } from './railStack.ts';

const card = { kind: 'card', cardId: 'c1' as ItemId } as const;
const session = { kind: 'session', agentId: 'a1' as AgentId } as const;

describe('rail stack', () => {
  it('pushes targets and steps back to the overview', () => {
    const stack = pushRail(pushRail([], card), session);
    expect(stack).toEqual([card, session]);
    expect(popRail(stack)).toEqual([card]);
    expect(popRail(popRail(stack))).toEqual([]);
  });

  it('keeps the stack when the shown target opens again', () => {
    const stack = pushRail([card], { kind: 'card', cardId: 'c1' as ItemId });
    expect(stack).toEqual([card]);
  });
});
