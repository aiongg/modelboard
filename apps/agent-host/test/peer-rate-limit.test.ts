import type { Agent, Timestamp } from '@modelboard/shared';
import {
  newAgentId,
  newMessageId,
  PEER_MACHINE_RATE,
  PEER_MACHINE_SENDERS,
  PEER_QUEUE_MAX,
} from '@modelboard/shared';
import { expect, it } from 'vitest';
import { PeerRateLimit } from '../src/tools/peer-rate-limit.ts';

const START = Date.parse('2026-01-01T00:00:00Z');
const iso = (ms: number): Timestamp => new Date(ms).toISOString() as Timestamp;
const agent = (fields: Partial<Agent> = {}): Agent =>
  ({
    id: newAgentId(),
    title: 'Builder',
    turnStartedAt: null,
    lastActivityAt: null,
    closedAt: null,
    ...fields,
  }) as Agent;

it('counts a waiting message until a turn of its target starts after it, not when a turn ends', () => {
  let now = START;
  const limit = new PeerRateLimit(() => now);
  // The target is in a turn that started before the messages came.
  const target = agent({ turnStartedAt: iso(now - 1_000) });
  const take = (sender: string, at: Agent = target): void => {
    limit.reserve({ machineId: null, agentId: sender, title: sender }, at, newMessageId()).commit();
  };
  for (let i = 0; i < PEER_QUEUE_MAX; i++) take(String(i % 10));
  expect(() => {
    take('other');
  }).toThrow(/waiting/);

  // That turn ends: the messages still wait for the next one.
  now += 1_000;
  const ended = { ...target, lastActivityAt: iso(now) };
  expect(() => {
    take('other', ended);
  }).toThrow(/waiting/);

  // The next turn starts and takes them.
  now += 1_000;
  const next = { ...ended, turnStartedAt: iso(now) };
  now += 1_000;
  expect(() => {
    take('other', next);
  }).not.toThrow();
});

it('limits a machine across its agents and the agents it sends from, and sweeps old keys', () => {
  let now = START;
  const limit = new PeerRateLimit(() => now);
  const from = (machineId: string, agentId: string = newAgentId()) => ({
    machineId,
    agentId,
    title: 'x',
  });

  // A new sender id for every message runs into the cap on senders.
  const target = agent();
  for (let i = 0; i < PEER_MACHINE_SENDERS.senders; i++) {
    limit.reserve(from('m1'), target, newMessageId()).commit();
  }
  expect(() => limit.reserve(from('m1'), target, newMessageId())).toThrow(
    /agents on that computer/,
  );

  // Few senders, many messages: the machine's own rate.
  const other = agent();
  for (let i = 0; i < PEER_MACHINE_RATE.messages; i++) {
    limit.reserve(from('m2', `s${String(i % 4)}`), other, newMessageId()).commit();
  }
  expect(() => limit.reserve(from('m2', 's0'), other, newMessageId())).toThrow(
    /the most one computer may send/,
  );

  expect(limit.size).toBeGreaterThan(0);
  now += 2 * 60 * 60_000;
  limit.sweep();
  expect(limit.size).toBe(0);
});
