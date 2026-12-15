import type { MachineMovePreview, MachineSummary } from '@modelboard/shared';
import { expect, it, vi } from 'vitest';
import { GatewayError } from '../ports/errors.ts';
import type { MachineGateway } from '../ports/machines.ts';
import { MachinesStore } from './machinesStore.svelte.ts';

const machine = (id: string, patch: Partial<MachineSummary> = {}): MachineSummary => ({
  id,
  name: id,
  online: true,
  allowAgents: false,
  mode: 'instance',
  ...patch,
});

const setup = (list: MachineSummary[]) => {
  const moveMock = vi.fn<MachineGateway['move']>();
  const previewMock = vi.fn<MachineGateway['movePreview']>();
  const gateway: MachineGateway = {
    list: () => Promise.resolve(list),
    remove: () => Promise.resolve(),
    update: (id) => Promise.resolve(machine(id)),
    createPairingCode: () => Promise.reject(new Error('unused')),
    movePreview: previewMock,
    move: moveMock,
  };
  return { store: new MachinesStore(gateway), moveMock, previewMock };
};

it('tells machines the hub holds from those that answer on their own, and notices a move', async () => {
  const { store, moveMock, previewMock } = setup([
    machine('mac'),
    machine('pi', { mode: 'runner' }),
    machine('old', {
      move: { phase: 'failed', error: 'Restart timed out; back in instance mode' },
    }),
  ]);
  await store.load();
  expect(store.held).toEqual(['pi']);
  expect(store.instances.map((m) => m.id)).toEqual(['mac', 'old']);
  // A failed move is shown but needs no fast polling.
  expect(store.moving).toBe(false);

  previewMock.mockRejectedValueOnce(new GatewayError('Hub unreachable', true));
  expect(await store.movePreview('mac')).toBeNull();
  expect(store.error).toBe('Hub unreachable');
  const preview: MachineMovePreview = { refusal: 'A worker is mid-turn', joins: [] };
  previewMock.mockResolvedValueOnce(preview);
  expect(await store.movePreview('mac')).toEqual(preview);

  moveMock.mockResolvedValueOnce(machine('mac', { mode: 'moving', move: { phase: 'checking' } }));
  expect(await store.move('mac')).toBe(true);
  expect(store.get('mac')?.move?.phase).toBe('checking');
  expect(store.moving).toBe(true);
  expect(store.instances.map((m) => m.id)).toContain('mac');
});
