import type { Agent } from '@modelboard/shared';
import { newAgentId, newMessageId, PEER_QUEUE_MAX, PEER_RATE } from '@modelboard/shared';
import { expect, it } from 'vitest';
import { PeerRateLimit } from '../src/peer/rate-limit.ts';

it('caps the messages waiting for one agent until it has finished a turn', () => {
  let now = Date.parse('2026-01-01T00:00:00Z');
  const limit = new PeerRateLimit(() => now);
  const target = { id: newAgentId(), title: 'Builder', lastActivityAt: null } as Agent;
  const take = (sender: string): void => {
    const messageId = newMessageId();
    limit.check(sender, sender, target, messageId);
    limit.record(sender, target, messageId);
  };
  // Many senders, each within its own rate.
  for (let i = 0; i < PEER_QUEUE_MAX; i++) take(`m/${String(i % 10)}`);
  expect(() => {
    take('m/other');
  }).toThrow(/waiting/);

  // The target's turn ends: what was waiting is no longer counted.
  now += 1_000;
  const done = { ...target, lastActivityAt: new Date(now).toISOString() } as Agent;
  now += 1_000;
  expect(() => {
    limit.check('m/other', 'other', done, newMessageId());
  }).not.toThrow();

  // A sender's own rate resets after its window.
  for (let i = 0; i < PEER_RATE.messages; i++) {
    const id = newMessageId();
    limit.check('m/fast', 'fast', done, id);
    limit.record('m/fast', done, id);
  }
  expect(() => {
    limit.check('m/fast', 'fast', done, newMessageId());
  }).toThrow(/in the last minute/);
  now += PEER_RATE.perMs + 1;
  expect(() => {
    limit.check('m/fast', 'fast', done, newMessageId());
  }).not.toThrow();
});
