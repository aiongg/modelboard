import {
  newAgentId,
  newProjectId,
  newTaskEventId,
  newTaskId,
  type FeedAgent,
  type TaskFeedMessage,
  type Timestamp,
} from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { EMPTY_FEED, newestSession, reduceFeed } from './taskFeed.ts';

const at = '2026-12-13T10:00:00.000Z' as Timestamp;
const taskId = newTaskId();
const session: FeedAgent = {
  id: newAgentId(),
  projectId: newProjectId(),
  taskId,
  role: 'implementer',
  title: 'Session',
  status: 'idle',
  turnStartedAt: null,
  backgroundJobs: 0,
  waitingPrompts: 0,
  lastActivityAt: null,
  closedAt: null,
  createdAt: at,
};

const snapshot = (sessions: FeedAgent[]): TaskFeedMessage => ({
  type: 'snapshot',
  tasks: [],
  dependencies: [],
  dependsOn: [],
  asks: [],
  sessions,
  chats: [],
  briefs: [],
  catchupHeads: [],
});

describe('reduceFeed', () => {
  it('keeps a session on its task when a worker of an earlier release reports it without one', () => {
    let feed = reduceFeed(EMPTY_FEED, snapshot([session]));
    feed = reduceFeed(feed, {
      type: 'agent.upserted',
      agent: { ...session, taskId: null, role: null, status: 'running' },
    });
    expect(feed.agents.get(session.id)).toMatchObject({
      taskId,
      role: 'implementer',
      status: 'running',
    });
    // Only a snapshot may say it has no task.
    feed = reduceFeed(feed, snapshot([{ ...session, taskId: null, role: null }]));
    expect(feed.agents.get(session.id)).toMatchObject({ taskId: null, role: null });
  });

  it('drops a chat once it is closed', () => {
    const chat: FeedAgent = { ...session, id: newAgentId(), taskId: null, role: null };
    let feed = reduceFeed(EMPTY_FEED, snapshot([session, chat]));
    feed = reduceFeed(feed, { type: 'agent.upserted', agent: { ...chat, closedAt: at } });
    expect([...feed.agents.keys()]).toEqual([session.id]);
  });

  it('follows dependency lines of the journal', () => {
    const dependsOnId = newTaskId();
    const line = (type: 'dependency_added' | 'dependency_removed'): TaskFeedMessage => ({
      type: 'task.event',
      event: { id: newTaskEventId(), taskId, at, actor: 'owner', type, payload: { dependsOnId } },
    });
    let feed = reduceFeed(EMPTY_FEED, line('dependency_added'));
    expect(feed.dependencies).toEqual([{ taskId, dependsOnId, createdAt: at }]);
    feed = reduceFeed(feed, line('dependency_removed'));
    expect(feed.dependencies).toEqual([]);
  });
});

describe('newestSession', () => {
  it('picks the latest session, and none for no sessions', () => {
    const older = {
      ...session,
      id: newAgentId(),
      createdAt: '2026-01-01T00:00:00.000Z' as Timestamp,
    };
    const newer = {
      ...session,
      id: newAgentId(),
      createdAt: '2026-02-01T00:00:00.000Z' as Timestamp,
    };
    expect(newestSession([newer, older])).toBe(newer);
    expect(newestSession<FeedAgent>([])).toBeUndefined();
  });
});
