import { describe, expect, it } from 'vitest';
import { ProjectEvent } from './events.ts';

describe('ProjectEvent', () => {
  it('reads an agent sent by a worker on an earlier release', () => {
    const agent = {
      id: '0b9f8e7a-1c2d-4e5f-8a9b-0c1d2e3f4a5b',
      projectId: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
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
    const parsed = ProjectEvent.safeParse({ type: 'agent.upserted', agent });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toMatchObject({ agent: { taskId: null, role: null } });
  });

  it('reads a board item sent by a worker on an earlier release', () => {
    const item = {
      id: '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a',
      boardId: '3e4f5a6b-7c8d-4e9f-8a1b-2c3d4e5f6a7b',
      kind: 'note',
      x: 0,
      y: 0,
      width: 192,
      height: 192,
      z: 1,
      data: { text: 'hi', color: 'yellow' },
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const parsed = ProjectEvent.safeParse({ type: 'board.item_upserted', item });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toMatchObject({
      item: { taskId: null, pinned: false, sourceSessionId: null, supersedesId: null },
    });
  });
});
