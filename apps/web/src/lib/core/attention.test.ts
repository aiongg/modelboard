import type { ProjectId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { needsYou, recentChats, projectActivity, type ChatAttention } from './attention.ts';

const A = 'aaaaaaaa-0000-4000-8000-000000000000' as ProjectId;
const B = 'bbbbbbbb-0000-4000-8000-000000000000' as ProjectId;

const chat = (id: string, over: Partial<ChatAttention>): ChatAttention => ({
  id,
  projectId: A,
  title: id,
  activity: 'idle',
  status: 'idle',
  turnStartedAt: null,
  activityAt: '2026-12-11T10:00:00.000Z',
  closed: false,
  ...over,
});

const chats = [
  chat('done-old', { activity: 'unread', activityAt: '2026-12-11T09:00:00.000Z' }),
  chat('done-new', { activity: 'unread', projectId: B }),
  chat('failed', { activity: 'error', activityAt: '2026-12-11T08:00:00.000Z' }),
  chat('asking', { activity: 'waiting', projectId: B, activityAt: '2026-12-11T07:00:00.000Z' }),
  chat('working', { activity: 'working', projectId: B }),
  chat('idle', {}),
  // Closing the window ended its turn: nothing left to act on.
  chat('closed-done', { activity: 'unread', closed: true }),
  chat('closed-failed', { activity: 'error', projectId: B, closed: true }),
];

describe('needsYou', () => {
  it('lists waiting, failed and unread chats, most urgent first, then newest', () => {
    expect(needsYou(chats).map((c) => c.id)).toEqual(['asking', 'failed', 'done-new', 'done-old']);
  });

  it('keeps a closed chat that still waits on a request', () => {
    const closedAsking = chat('closed-asking', { activity: 'waiting', closed: true });
    expect(needsYou([closedAsking]).map((c) => c.id)).toEqual(['closed-asking']);
  });
});

describe('projectActivity', () => {
  it('gives each project its most urgent activity and leaves idle ones out', () => {
    expect(projectActivity(chats)).toEqual(
      new Map([
        [A, 'error'],
        [B, 'waiting'],
      ]),
    );
    expect(projectActivity([chat('w', { activity: 'working', projectId: B })])).toEqual(
      new Map([[B, 'working']]),
    );
    expect(projectActivity([chat('c', { activity: 'unread', closed: true })]).size).toBe(0);
  });
});

describe('recentChats', () => {
  it('lists the open chats of every project that needsYou leaves out, newest first', () => {
    const older = chat('idle-old', { projectId: B, activityAt: '2026-12-11T06:00:00.000Z' });
    expect(recentChats([...chats, older]).map((c) => c.id)).toEqual([
      'working',
      'idle',
      'idle-old',
    ]);
  });
});
