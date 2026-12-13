import { describe, expect, it } from 'vitest';
import { withProjectNames } from './legacy-names.ts';
import { WorkerStreamMessage } from './worker.ts';

const projectId = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

describe('withProjectNames', () => {
  it('reads a host event from a worker on an earlier release', () => {
    const event = {
      type: 'event',
      event: { workspaceId: projectId, event: { type: 'board.item_deleted', itemId: projectId } },
    };
    const parsed = WorkerStreamMessage.parse(withProjectNames(event));
    expect(parsed).toEqual({
      type: 'event',
      event: { projectId, event: { type: 'board.item_deleted', itemId: projectId } },
    });
  });

  it('renames nested ids, open_agents paths and the project upsert', () => {
    expect(
      withProjectNames({
        args: { agents: [{ title: 'a', workspacePath: '~/x' }] },
        agent: { id: 'a', workspaceId: projectId },
        upsert: { type: 'workspace.upserted', workspace: { id: projectId } },
      }),
    ).toEqual({
      args: { agents: [{ title: 'a', projectPath: '~/x' }] },
      agent: { id: 'a', projectId },
      upsert: { type: 'project.upserted', project: { id: projectId } },
    });
  });

  it('leaves transcript entries and current names as they are', () => {
    const entry = { type: 'agent.entry', entry: { input: { workspacePath: '~/x' } } };
    expect(withProjectNames(entry)).toBe(entry);
    const current = { projectId, text: 'workspaceId', list: [1, null] };
    expect(withProjectNames(current)).toEqual(current);
    const date = new Date(0);
    expect((withProjectNames({ workspaceId: projectId, date }) as { date: Date }).date).toBe(date);
  });
});
