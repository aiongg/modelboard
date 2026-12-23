import { newAgentId, newProjectId } from '@modelboard/shared';
import type { ActiveAgent, Timestamp } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { contextGroups, contextMarks, handoffState, reminderMark } from './activeAgents.ts';

const at = (time: string) => `2026-01-01T${time}:00.000Z` as Timestamp;

const agent = (usedTokens: number | null, fields: Partial<ActiveAgent> = {}): ActiveAgent => ({
  id: newAgentId(),
  projectId: newProjectId(),
  title: 'Chat',
  model: 'claude-opus-5-6',
  account: null,
  status: 'idle',
  turnStartedAt: at('10:00'),
  backgroundJobs: 0,
  waitingPrompts: 0,
  lastActivityAt: at('10:05'),
  context: usedTokens === null ? null : { usedTokens, maxTokens: 1_000_000 },
  handoff: null,
  freshStart: null,
  createdAt: at('09:00'),
  task: null,
  ...fields,
});

const sizes = (agents: readonly ActiveAgent[], setting: number | null) =>
  contextGroups(agents, reminderMark(setting)).map((g) => [
    g.id,
    g.agents.map((a) => a.context?.usedTokens ?? null),
  ]);

describe('contextGroups', () => {
  it('groups by the marks, largest first, with a small window held to its own limit', () => {
    const small = agent(160_000, { context: { usedTokens: 160_000, maxTokens: 200_000 } });
    const agents = [agent(null), agent(90_000), agent(300_000), small, agent(612_000)];
    expect(sizes(agents, 100_000)).toEqual([
      ['over', [612_000, 160_000]],
      ['warn', [300_000]],
      ['under', [90_000, null]],
    ]);
  });

  it('groups at 250k while reminders are off, and leaves out empty groups', () => {
    expect(sizes([agent(240_000), agent(260_000)], null)).toEqual([
      ['warn', [260_000]],
      ['under', [240_000]],
    ]);
  });
});

it('marks no reminder on a window whose limit comes first', () => {
  expect(contextMarks(1_000_000, 250_000)).toMatchObject({ reminder: 0.25, limit: 0.5 });
  expect(contextMarks(200_000, 250_000)).toMatchObject({ reminder: null, limit: 0.75 });
});

it('says Asked until the handoff is written, then done until the next turn', () => {
  const handoff = { turnStartedAt: at('11:00'), afterActivityAt: null, manual: true };
  const turn = agent(300_000, { status: 'running', turnStartedAt: at('11:00'), handoff });
  expect(handoffState(agent(300_000), false)).toBe('none');
  expect(handoffState(agent(300_000), true)).toBe('asked');
  expect(handoffState(turn, false)).toBe('asked');
  const written: ActiveAgent = { ...turn, status: 'idle', lastActivityAt: at('11:02') };
  expect(handoffState(written, false)).toBe('done');
  expect(handoffState({ ...written, turnStartedAt: at('11:30') }, false)).toBe('none');
  // It was interrupted: it can be asked again.
  expect(handoffState({ ...turn, status: 'idle' }, false)).toBe('none');
});
