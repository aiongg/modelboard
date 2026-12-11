import { describe, expect, it } from 'vitest';
import { WorkspaceEvent } from './events.ts';

describe('WorkspaceEvent', () => {
  it('reads an agent sent by a worker on an earlier release', () => {
    const agent = {
      id: '0b9f8e7a-1c2d-4e5f-8a9b-0c1d2e3f4a5b',
      workspaceId: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      title: 'Agent',
      model: 'opus',
      effort: 'high',
      account: null,
      parentAgentId: null,
      claudeSessionId: null,
      status: 'running',
      lastActivityAt: null,
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: 0,
      },
      context: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const parsed = WorkspaceEvent.safeParse({ type: 'agent.upserted', agent });
    expect(parsed.success).toBe(true);
  });
});
