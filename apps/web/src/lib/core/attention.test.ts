import type { WorkspaceId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { needsYou, recentChats, workspaceActivity, type ChatAttention } from './attention.ts';

const A = 'aaaaaaaa-0000-4000-8000-000000000000' as WorkspaceId;
const B = 'bbbbbbbb-0000-4000-8000-000000000000' as WorkspaceId;

const chat = (id: string, over: Partial<ChatAttention>): ChatAttention => ({
  id,
  workspaceId: A,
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
  chat('done-new', { activity: 'unread', workspaceId: B }),
  chat('failed', { activity: 'error', activityAt: '2026-12-11T08:00:00.000Z' }),
  chat('asking', { activity: 'waiting', workspaceId: B, activityAt: '2026-12-11T07:00:00.000Z' }),
  chat('working', { activity: 'working', workspaceId: B }),
  chat('idle', {}),
  // Closing the window ended its turn: nothing left to act on.
  chat('closed-done', { activity: 'unread', closed: true }),
  chat('closed-failed', { activity: 'error', workspaceId: B, closed: true }),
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

describe('workspaceActivity', () => {
  it('gives each workspace its most urgent activity and leaves idle ones out', () => {
    expect(workspaceActivity(chats)).toEqual(
      new Map([
        [A, 'error'],
        [B, 'waiting'],
      ]),
    );
    expect(workspaceActivity([chat('w', { activity: 'working', workspaceId: B })])).toEqual(
      new Map([[B, 'working']]),
    );
    expect(workspaceActivity([chat('c', { activity: 'unread', closed: true })]).size).toBe(0);
  });
});

describe('recentChats', () => {
  it('lists the open chats of every workspace that needsYou leaves out, newest first', () => {
    const older = chat('idle-old', { workspaceId: B, activityAt: '2026-12-11T06:00:00.000Z' });
    expect(recentChats([...chats, older]).map((c) => c.id)).toEqual([
      'working',
      'idle',
      'idle-old',
    ]);
  });
});
