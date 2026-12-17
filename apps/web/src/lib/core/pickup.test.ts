import {
  DEFAULT_SETTINGS,
  type AgentEntry,
  type AgentId,
  type MessageId,
  type Timestamp,
} from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import type { OutgoingMessage } from './transcript.ts';
import { newsEndedAt } from './agentStatus.ts';
import {
  coldOffer,
  describeOffer,
  handoffBlocked,
  handoffOffer,
  isClearCommand,
  pickupBlocked,
  sentSinceLastTurn,
} from './pickup.ts';

const now = Date.parse('2026-01-01T12:00:00.000Z');
const endedAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString() as Timestamp;
const chat = (minutesIdle: number, usedTokens: number, status = 'idle' as const) => ({
  status,
  lastActivityAt: endedAgo(minutesIdle),
  context: { usedTokens, maxTokens: 1_000_000 },
});

describe('coldOffer', () => {
  it('offers a pickup only for an idle chat past both limits', () => {
    expect(coldOffer(chat(55, 150_000), DEFAULT_SETTINGS, now)).toEqual({
      reason: 'cold',
      idleMs: 55 * 60_000,
      usedTokens: 150_000,
    });
    expect(coldOffer(chat(54, 400_000), DEFAULT_SETTINGS, now)).toBeNull();
    expect(coldOffer(chat(120, 149_999), DEFAULT_SETTINGS, now)).toBeNull();
    expect(
      coldOffer({ ...chat(120, 400_000), status: 'running' }, DEFAULT_SETTINGS, now),
    ).toBeNull();
    expect(coldOffer({ ...chat(120, 400_000), context: null }, DEFAULT_SETTINGS, now)).toBeNull();
    const limits = { coldAfterMinutes: 5, coldContextTokens: 1_000 };
    expect(coldOffer(chat(6, 2_000), limits, now)).not.toBeNull();
  });

  it('says how long and how large', () => {
    const offer = coldOffer(chat(72, 180_000), DEFAULT_SETTINGS, now);
    expect(offer && describeOffer(offer)).toBe(
      'Idle 1 h 12 min with 180k tokens of context: the next message rereads all of it.',
    );
  });

  it('stops asking once a message went to the chat after its last turn', () => {
    const ended = endedAgo(90);
    const sent = {
      id: 'm1',
      agentId: 'a1',
      seq: 9,
      createdAt: endedAgo(1),
      kind: 'user_message',
      text: 'hi',
      source: 'user',
      attachments: [],
      pickup: null,
    } as unknown as AgentEntry;
    expect(sentSinceLastTurn(ended, [], [])).toBe(false);
    expect(sentSinceLastTurn(ended, [{ ...sent, createdAt: endedAgo(95) }], [])).toBe(false);
    expect(sentSinceLastTurn(ended, [sent], [])).toBe(true);
    const failed = { id: 'm2' as MessageId, text: 'hi', createdAt: endedAgo(1), attachments: [] };
    expect(
      sentSinceLastTurn(ended, [], [{ ...failed, state: 'failed' } satisfies OutgoingMessage]),
    ).toBe(true);
  });

  it('offers a handoff after an automatic handoff turn until another turn starts', () => {
    const turnStartedAt = endedAgo(3);
    const handedOff = {
      ...chat(2, 180_000),
      turnStartedAt,
      handoff: { turnStartedAt, afterActivityAt: endedAgo(53), manual: false },
    };
    const offer = handoffOffer(handedOff, now);
    expect(offer).toMatchObject({ reason: 'handoff', usedTokens: 180_000 });
    expect(offer && describeOffer(offer)).toContain('Handoff written');
    expect(handoffOffer({ ...handedOff, status: 'running' }, now)).toBeNull();
    // A failed handoff turn kept the last activity of the turn before it.
    expect(handoffOffer({ ...handedOff, lastActivityAt: endedAgo(53) }, now)).toBeNull();
    const later = { ...handedOff, turnStartedAt: endedAgo(1) };
    expect(handoffOffer(later, now)).toBeNull();
    // The handoff turn is not news: unread goes by the turn before it.
    expect(newsEndedAt(handedOff)).toBe(endedAgo(53));
    expect(newsEndedAt(later)).toBe(endedAgo(2));
    // One the user asked for is news, and offered the same way.
    const asked = { ...handedOff, handoff: { ...handedOff.handoff, manual: true } };
    expect(handoffOffer(asked, now)).toMatchObject({ reason: 'handoff' });
    expect(newsEndedAt(asked)).toBe(endedAgo(2));
  });

  it('lets the user ask for a handoff only with nothing running or on its way', () => {
    const idle = {
      status: 'idle' as const,
      claudeSessionId: 'sess-1',
      handoff: null,
      turnStartedAt: null,
    };
    const message = (state: OutgoingMessage['state'], handoff = false): OutgoingMessage => ({
      id: 'm1' as MessageId,
      text: handoff ? '' : 'hi',
      createdAt: endedAgo(0),
      attachments: [],
      state,
      handoff,
    });
    expect(handoffBlocked(idle, [])).toBeNull();
    expect(handoffBlocked({ ...idle, status: 'error' }, [])).toBeNull();
    expect(handoffBlocked(idle, [message('failed')])).toBeNull();
    expect(handoffBlocked({ ...idle, claudeSessionId: null }, [])).not.toBeNull();
    expect(handoffBlocked({ ...idle, status: 'awaiting_permission' }, [])).not.toBeNull();
    expect(handoffBlocked(idle, [message('sent')])).not.toBeNull();
    expect(handoffBlocked(idle, [message('sending', true)])).toBe('Handoff requested.');
    const at = endedAgo(1);
    const handoff = { turnStartedAt: at, afterActivityAt: null, manual: true };
    const turn = { ...idle, status: 'running' as const, turnStartedAt: at, handoff };
    expect(handoffBlocked(turn, [])).toBe('Handoff requested.');
    expect(handoffBlocked({ ...turn, handoff: { ...handoff, manual: false } }, [])).toBe(
      'Available once the turn ends.',
    );
  });

  it('blocks a pickup like a handoff, and from a chat still waiting on its own pickup', () => {
    const idle = {
      status: 'idle' as const,
      claudeSessionId: 'sess-1',
      handoff: null,
      turnStartedAt: null,
      pendingPickup: null,
    };
    expect(pickupBlocked(idle, [])).toBeNull();
    expect(pickupBlocked({ ...idle, status: 'running' }, [])).toBe('Available once the turn ends.');
    const waiting = { agentId: 'a' as AgentId, itemId: null, title: 'Old', fork: false };
    expect(pickupBlocked({ ...idle, claudeSessionId: null, pendingPickup: waiting }, [])).toBe(
      'Available once this chat has picked up.',
    );
  });

  it('lets /clear through', () => {
    expect(isClearCommand(' /clear ')).toBe(true);
    expect(isClearCommand('/clear now')).toBe(true);
    expect(isClearCommand('/clearly')).toBe(false);
    expect(isClearCommand('please /clear')).toBe(false);
  });
});
