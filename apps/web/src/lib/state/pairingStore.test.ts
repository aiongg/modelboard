import type { MachineSummary } from '@modelboard/shared';
import { expect, it, vi } from 'vitest';
import { GatewayError } from '../ports/errors.ts';
import type { MachineGateway } from '../ports/machines.ts';
import { MachinesStore } from './machinesStore.svelte.ts';
import { PairingStore } from './pairingStore.svelte.ts';

const machine = (id: string, online = true): MachineSummary => ({ id, name: id, online });

const setup = (initial: MachineSummary[]) => {
  let list = initial;
  const removeMock = vi.fn<(id: string) => Promise<void>>(() => Promise.resolve());
  const gateway: MachineGateway = {
    list: () => Promise.resolve(list),
    rename: (id: string, name: string) => Promise.resolve({ id, name, online: true }),
    remove: (id: string) => {
      list = list.filter((m) => m.id !== id);
      return removeMock(id);
    },
    createPairingCode: () =>
      Promise.resolve({ code: 'ABCD-EFGH', expiresAt: '2030-01-01T00:00:00.000Z' }),
  };
  const machines = new MachinesStore(gateway);
  return {
    removeMock,
    machines,
    pairing: new PairingStore(gateway, machines),
    set: (l: MachineSummary[]) => (list = l),
  };
};

it('shows connected when a machine appears that was not there when the code was made', async () => {
  const { pairing, set } = setup([machine('old')]);
  await pairing.start();
  expect(pairing.code?.code).toBe('ABCD-EFGH');
  await pairing.refresh();
  expect(pairing.connected).toBeNull();
  set([machine('old'), machine('new')]);
  await pairing.refresh();
  expect(pairing.connected?.id).toBe('new');
  expect(pairing.code).toBeNull();
});

it('does not make a code when the machine list cannot be read', async () => {
  const create = vi.fn<MachineGateway['createPairingCode']>();
  const gateway: MachineGateway = {
    list: () => Promise.reject(new GatewayError('offline', true)),
    remove: () => Promise.resolve(),
    rename: () => Promise.reject(new GatewayError('offline', true)),
    createPairingCode: create,
  };
  const pairing = new PairingStore(gateway, new MachinesStore(gateway));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await pairing.start();
  expect(pairing.code).toBeNull();
  expect(pairing.error).not.toBeNull();
  expect(create).not.toHaveBeenCalled();
});

it('keeps a machine in the list when removing it fails', async () => {
  const { removeMock, machines } = setup([machine('a'), machine('b')]);
  await machines.load();
  removeMock.mockRejectedValueOnce(new GatewayError('Hub unreachable', true));
  expect(await machines.remove('a')).toBe(false);
  expect(machines.list.map((m) => m.id)).toEqual(['a', 'b']);
  expect(machines.error).toBe('Hub unreachable');
  expect(await machines.remove('a')).toBe(true);
  expect(machines.list.map((m) => m.id)).toEqual(['b']);
});

it('shows a new name only once the hub has taken it', async () => {
  const renameMock = vi.fn<MachineGateway['rename']>();
  const gateway: MachineGateway = {
    list: () => Promise.resolve([machine('a'), machine('b')]),
    remove: () => Promise.resolve(),
    rename: renameMock,
    createPairingCode: () => Promise.reject(new Error('unused')),
  };
  const machines = new MachinesStore(gateway);
  await machines.load();
  renameMock.mockRejectedValueOnce(new GatewayError('Hub unreachable', true));
  expect(await machines.rename('a', 'Studio')).toBe(false);
  expect(machines.get('a')?.name).toBe('a');
  expect(machines.error).toBe('Hub unreachable');
  renameMock.mockResolvedValueOnce({ id: 'a', name: 'Studio', online: true });
  expect(await machines.rename('a', 'Studio')).toBe(true);
  expect(machines.list.map((m) => m.name)).toEqual(['Studio', 'b']);
  expect(machines.error).toBeNull();
});
