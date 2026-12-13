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
  it('read what was saved before workspaces were called projects', () => {
    const ops = SavedOps.parse([
      { kind: 'createAgent', itemId: 'i', workspaceId: id, input: { x: 0 } },
      { kind: 'pickUpAgent', itemId: 'j', workspaceId: id, agent: { workspaceId: id } },
    ]);
    expect(ops).toMatchObject([
      { kind: 'createAgent', projectId: id },
      { kind: 'pickUpAgent', projectId: id, agent: { projectId: id } },
    ]);
    expect(ops[0]).not.toHaveProperty('workspaceId');
    expect(SavedDevicePref.parse({ workspaceId: id, agentId: id })).toEqual({
      projectId: id,
      agentId: id,
    });
    expect(SavedMachineProjects.parse({ homeDir: '/h', workspaces: [project] })).toEqual({
      homeDir: '/h',
      // Saved before projects had keys: one is derived from the path.
      projects: [{ ...project, key: 'AP', color: expect.any(String) as unknown }],
    });
  });
});
