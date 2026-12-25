import { newAgentId } from '@modelboard/shared';
import type { Agent, AgentEntry, AgentId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { readOwnerTalk } from '../src/application/owner-talk.ts';

const other = newAgentId();

/** A transcript in short: `owner: …`, `agent: …` (another agent's message), `reply: …`, `end`. */
const transcript = (agentId: AgentId, lines: readonly string[]): AgentEntry[] =>
  lines.map((line, i) => {
    const [who = '', text = ''] = line.split(': ');
    const base = {
      id: `entry-${String(i)}`,
      agentId,
      seq: i + 1,
      createdAt: `2026-12-25T10:00:${String(i).padStart(2, '0')}.000Z`,
    };
    if (who === 'reply') return { ...base, kind: 'assistant_text', text };
    if (who === 'end') return { ...base, kind: 'turn_result', isError: false };
    return {
      ...base,
      kind: 'user_message',
      text,
      source: who === 'owner' ? 'user' : { agentId: other },
      sent: true,
      attachments: [],
      pickup: null,
      handoff: false,
    };
  }) as unknown as AgentEntry[];

const read = async (chats: readonly (readonly string[])[]): Promise<string[]> => {
  const sessions: Agent[] = [];
  const entries = new Map<AgentId, AgentEntry[]>();
  for (const lines of chats) {
    const id = newAgentId();
    sessions.push({ id, parentAgentId: sessions.at(-1)?.id ?? null } as Agent);
    entries.set(id, transcript(id, lines));
  }
  const last = sessions.at(-1);
  if (!last) return [];
  const talk = await readOwnerTalk(
    { listRecent: (id) => Promise.resolve(entries.get(id) ?? []) },
    sessions,
    last,
  );
  return talk.map((m) => `${m.author === null ? 'owner' : 'reply'}: ${m.text}`);
};

describe('readOwnerTalk', () => {
  it('keeps the owner’s messages with the replies around them, not the traffic between agents', async () => {
    const talk = await read([
      [
        'agent: status 1',
        'reply: noted 1',
        'end',
        'agent: status 2',
        'reply: shall I use one branch?',
        'end',
        'owner: yes, and fix the handoffs',
        'reply: looking',
        'agent: status 3',
        'reply: changed both',
        'end',
        'agent: status 4',
        'reply: noted 4',
        'end',
      ],
    ]);
    expect(talk).toEqual([
      'reply: shall I use one branch?',
      'owner: yes, and fix the handoffs',
      'reply: looking',
      'reply: changed both',
      'reply: noted 4',
    ]);
  });

  it('goes back through earlier sessions, newest first, until it is full', async () => {
    const long = 'x'.repeat(4_900);
    const talk = await read([
      ['owner: forgotten', `reply: ${long}`, 'end'],
      ['owner: early', `reply: a${long}`, 'end', 'owner: b', `reply: b${long}`, 'end'],
      ['owner: c', `reply: c${long}`, 'end', 'owner: d', `reply: d${long}`, 'end'],
      ['agent: status', 'reply: only agents here', 'end'],
      ['owner: e', `reply: e${long}`, 'end', 'owner: f', `reply: f${long}`, 'end'],
    ]);
    expect(talk[0]).toBe('owner: early');
    expect(talk.at(-1)).toBe(`reply: f${long}`);
    expect(talk).not.toContain('reply: only agents here');
  });
});
