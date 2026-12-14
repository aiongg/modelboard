import { describe, expect, it } from 'vitest';
import { SavedDevicePref, SavedMachineProjects, SavedOps } from './savedRecords.ts';

const id = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const project = {
  id,
  path: '/srv/app',
  open: true,
  tabIndex: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  lastOpenedAt: '2026-01-01T00:00:00.000Z',
};

describe('saved records', () => {
  it('drops item ops saved after an agent was created, which targeted its old window', () => {
    const ops = SavedOps.parse([
      { kind: 'createAgent', itemId: 'i', projectId: id, input: { agentId: id } },
      { kind: 'updateItem', itemId: 'i', input: { x: 1 } },
      { kind: 'deleteItem', itemId: 'i' },
    ]);
    expect(ops.map((op) => op.kind)).toEqual(['createAgent']);
    const plain = SavedOps.parse([{ kind: 'updateItem', itemId: 'i', input: { x: 1 } }]);
    expect(plain).toHaveLength(1);
  });

  it('read what was saved before workspaces were called projects', () => {
    const ops = SavedOps.parse([
      { kind: 'createAgent', itemId: 'i', workspaceId: id, input: { agentId: id, x: 0 } },
      {
        kind: 'pickUpAgent',
        itemId: 'j',
        workspaceId: id,
        input: { agentId: id },
        agent: { workspaceId: id },
      },
      // Put a chat's window back; agents have none, so it is dropped.
      { kind: 'openAgentWindow', itemId: 'k', agentId: id, input: { itemId: 'k' } },
    ]);
    expect(ops).toMatchObject([
      { kind: 'createAgent', projectId: id },
      { kind: 'pickUpAgent', projectId: id, agent: { projectId: id } },
    ]);
    expect(ops).toHaveLength(2);
    expect(ops[0]).not.toHaveProperty('workspaceId');
    expect(SavedDevicePref.safeParse({ workspaceId: id, agentId: id }).success).toBe(false);
    expect(SavedMachineProjects.parse({ homeDir: '/h', workspaces: [project] })).toEqual({
      homeDir: '/h',
      // Saved before projects had keys: one is derived from the path.
      projects: [
        {
          ...project,
          key: 'AP',
          numberingProjectId: null,
          taskKey: 'AP',
          color: expect.any(String) as unknown,
          remotes: [],
          machineId: null,
        },
      ],
    });
  });
});
