import { newAgentId } from '@modelboard/shared';
import pino from 'pino';
import { expect, it } from 'vitest';
import { MachineSlots, SlotScheduler } from '../src/supervisor/slot-scheduler.ts';

const logger = pino({ level: 'silent' });

it('counts a machine’s turns apart from the hub’s and never waits for the hub’s memory', () => {
  const hub = new SlotScheduler({
    maxRunning: 1,
    minFreeBytes: 1_000,
    probe: { availableBytes: () => 10 },
    logger,
  });
  const machines = new MachineSlots(1, logger);
  const [a, b, c] = [newAgentId(), newAgentId(), newAgentId()];
  // The hub is short of memory, so its turn waits; the machine's does not.
  expect(hub.request(a, () => undefined)).toBe(false);
  expect(machines.of('m1').request(b, () => undefined)).toBe(true);
  // Another machine has its own count.
  expect(machines.of('m2').request(c, () => undefined)).toBe(true);
  expect(machines.of('m1')).toBe(machines.of('m1'));
  hub.close();
  machines.close();
});
