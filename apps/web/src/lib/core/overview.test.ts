import type {
  AgentEntry,
  AgentId,
  EntryId,
  PermissionRequestId,
  Timestamp,
} from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { agentCardDetail, overviewBelowZoom, plainText } from './overview.ts';

const agentId = '00000000-0000-4000-8000-000000000001' as AgentId;
const createdAt = '2026-01-01T00:00:00.000Z' as Timestamp;
let seq = 0;
const base = (id: string) => ({ id: id as EntryId, agentId, seq: ++seq, createdAt });

const text = (id: string, body: string): AgentEntry => ({
  ...base(id),
  kind: 'assistant_text',
  text: body,
});
const request = (
  id: string,
  decision: 'pending' | 'allowed',
  toolName = 'Bash',
  input: unknown = { command: 'rm -rf build' },
): AgentEntry => ({
  ...base(id),
  kind: 'permission_request',
  requestId: `req-${id}` as PermissionRequestId,
  toolName,
  input,
  title: null,
  reason: null,
  decision,
});

describe('overviewBelowZoom', () => {
  it('switches where chat text would render under 11 screen pixels', () => {
    expect(overviewBelowZoom(16) * 16).toBeCloseTo(11);
    expect(overviewBelowZoom(14)).toBeGreaterThan(overviewBelowZoom(16));
  });
});

describe('agentCardDetail', () => {
  it('shows the end of the last reply as plain lines', () => {
    const detail = agentCardDetail(
      [text('a', 'old'), text('b', '## Done\n\nAll **tests** pass, see [log](x).\n\n```\nok\n```')],
      null,
    );
    expect(detail).toEqual({ kind: 'reply', text: 'Done\nAll tests pass, see log.\nok' });
  });

  it('prefers the text being streamed', () => {
    const detail = agentCardDetail([text('a', 'old')], {
      entryId: 'x' as EntryId,
      kind: 'text',
      text: 'new',
    });
    expect(detail).toEqual({ kind: 'reply', text: 'new' });
  });

  it('puts a pending request before the reply', () => {
    expect(agentCardDetail([request('r', 'pending'), text('a', 'hi')], null)).toEqual({
      kind: 'request',
      text: 'Allow Bash?\nrm -rf build',
    });
    expect(agentCardDetail([request('r', 'allowed'), text('a', 'hi')], null)?.kind).toBe('reply');
  });

  it('shows a question as asked', () => {
    const asked = request('q', 'pending', 'AskUserQuestion', {
      questions: [{ question: 'Which branch?', options: [] }],
    });
    expect(agentCardDetail([asked], null)).toEqual({ kind: 'request', text: 'Which branch?' });
  });

  it('keeps only the end of a long reply, from a word', () => {
    const detail = agentCardDetail([text('a', `${'word '.repeat(400)}end`)], null);
    expect(detail?.text.startsWith('…word')).toBe(true);
    expect(detail?.text.endsWith('end')).toBe(true);
    expect(detail?.text.length).toBeLessThanOrEqual(601);
  });

  it('is null without text', () => {
    expect(agentCardDetail([], null)).toBeNull();
    expect(plainText('```\n```')).toBe('');
  });
});
