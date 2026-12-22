import { DEFAULT_MAX_RUNNING_AGENTS, newAgentId } from '@modelboard/shared';
import pino from 'pino';
import { expect, it } from 'vitest';
import { MachineSlots, SlotScheduler } from '../src/supervisor/slot-scheduler.ts';

const logger = pino({ level: 'silent' });
const noop = () => undefined;

it('counts a machine’s turns apart from the hub’s and never waits for the hub’s memory', () => {
  const hub = new SlotScheduler({
    maxRunning: 1,
    minFreeBytes: 1_000,
    probe: { availableBytes: () => 10 },
    logger,
  });
  const machines = new MachineSlots(logger);
  machines.setLimits({ m1: 1, m2: 1 });
  const [a, b, c] = [newAgentId(), newAgentId(), newAgentId()];
  // The hub is short of memory, so its turn waits; the machine's does not.
  expect(hub.request(a, noop)).toBe(false);
  expect(machines.of('m1').request(b, noop)).toBe(true);
  // Another machine has its own count.
  expect(machines.of('m2').request(c, noop)).toBe(true);
  expect(machines.of('m1')).toBe(machines.of('m1'));
  hub.close();
  machines.close();
});

it('admits waiting turns when the limit rises, and lets running ones finish when it falls', () => {
  const slots = new SlotScheduler({
    maxRunning: 1,
    minFreeBytes: 0,
    probe: { availableBytes: () => null },
    logger,
  });
  const admitted: string[] = [];
  const [a, b, c, d] = [newAgentId(), newAgentId(), newAgentId(), newAgentId()];
  slots.request(a, noop);
  slots.request(b, () => admitted.push('b'));
  slots.request(c, () => admitted.push('c'));
  slots.setMaxRunning(3);
  expect(admitted).toEqual(['b', 'c']);

  slots.setMaxRunning(1);
  expect(slots.running).toBe(3);
  expect(slots.request(d, () => admitted.push('d'))).toBe(false);
  slots.release(a);
  slots.release(b);
  expect(admitted).toEqual(['b', 'c']);
  slots.release(c);
  expect(admitted).toEqual(['b', 'c', 'd']);
  slots.close();
});

it('gives a machine without a limit of its own the default, and applies a new limit at once', () => {
  const machines = new MachineSlots(logger);
  const slots = machines.of('m1');
  for (let i = 0; i < DEFAULT_MAX_RUNNING_AGENTS; i++) {
    expect(slots.request(newAgentId(), noop)).toBe(true);
  }
  let admitted = false;
  expect(slots.request(newAgentId(), () => (admitted = true))).toBe(false);
  machines.setLimits({ m2: 200 });
  expect(admitted).toBe(false);
  machines.setLimits({ m1: DEFAULT_MAX_RUNNING_AGENTS + 1 });
  expect(admitted).toBe(true);
  machines.close();
});
