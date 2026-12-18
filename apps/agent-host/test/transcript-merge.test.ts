import {
  PROVISIONAL_SEQ_MIN,
  SPAN,
  type AgentEntry,
  type AgentEntryDraft,
  type AgentId,
  type EntryId,
  type Timestamp,
} from '@modelboard/shared';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionFileIndex } from '../src/runtime/session-file.ts';
import {
  entriesAfter,
  mergeTranscript,
  nextProvisionalSeq,
  type TranscriptMark,
} from '../src/sessions/transcript-merge.ts';
import {
  assistantLine,
  bookkeeping,
  jsonl,
  text,
  thinking,
  toolResultLine,
  toolUse,
  userLine,
  type Line,
} from './session-fixtures.ts';

const agentId = 'aaaaaaaa-0000-4000-8000-000000000001' as AgentId;
const at = '2026-01-02T03:04:05.000Z' as Timestamp;

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'transcript-merge-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const indexOf = async (name: string, content: string): Promise<SessionFileIndex> => {
  const path = join(dir, name);
  await writeFile(path, content);
  const index = new SessionFileIndex(path);
  await index.update();
  return index;
};

const notice = (id: string, after: string | null, seq: number, ordinal: number | null = 1) =>
  mark({ id: id as EntryId, agentId, createdAt: at, kind: 'notice', text: id }, after, seq, {
    sessionOrdinal: ordinal,
  });

const userMark = (
  id: string,
  messageText: string,
  seq: number,
  claudeUuid: string | null,
  blockIndex = 0,
  after: string | null = null,
) =>
  mark(
    {
      id: id as EntryId,
      agentId,
      createdAt: at,
      kind: 'user_message',
      text: messageText,
      source: { agentId },
      attachments: [],
      pickup: null,
      handoff: false,
      manualHandoff: false,
      midTurn: false,
    },
    after,
    seq,
    { claudeUuid, blockIndex },
  );

function mark(
  entry: AgentEntryDraft,
  afterEntryId: string | null,
  seq: number,
  extra: Partial<TranscriptMark> = {},
): TranscriptMark {
  return {
    entry,
    seq,
    sessionOrdinal: 1,
    afterEntryId,
    claudeUuid: null,
    blockIndex: null,
    ...extra,
  };
}

const liveEntry = (id: string, seq: number, extra: Partial<AgentEntry> = {}): AgentEntry =>
  ({
    id: id as EntryId,
    agentId,
    createdAt: at,
    seq,
    kind: 'assistant_text',
    text: id,
    ...extra,
  }) as AgentEntry;

describe('mergeTranscript', () => {
  it('orders file entries, marks, legacy rows and the live tail', async () => {
    const one = await indexOf(
      'one.jsonl',
      jsonl([
        ...bookkeeping(),
        userLine('hello', {}, 'u-1'),
        assistantLine('msg_1', text('Hi')),
        assistantLine('msg_1', toolUse('toolu_1')),
        toolResultLine('toolu_1', 'ok'),
        assistantLine('msg_2', text('Done')),
      ]),
    );
    const two = await indexOf(
      'two.jsonl',
      jsonl([
        userLine([text('first'), text('second')], {}, 'u-2'),
        userLine('typed in the terminal', {}, 'u-3'),
        assistantLine('msg_3', text('Both')),
        assistantLine('msg_3', toolUse('toolu_9')),
      ]),
    );
    const p = PROVISIONAL_SEQ_MIN;
    const entries = mergeTranscript({
      agentId,
      bands: [
        { ordinal: 1, file: one },
        { ordinal: 2, file: two },
      ],
      marks: [
        userMark('u-1', '', 1, 'u-1'),
        mark(
          {
            id: 'perm' as EntryId,
            agentId,
            createdAt: at,
            kind: 'permission_request',
            requestId: 'r' as never,
            toolName: 'Bash',
            input: {},
            title: null,
            reason: null,
            decision: 'allowed',
            answers: null,
          },
          'toolu_1',
          2,
        ),
        notice('turn', 'msg_2:0', 3),
        notice('after-turn', 'turn', 4),
        notice('lost', 'gone', 5),
        notice('cleared', null, 6, 2),
        userMark('u-2', 'first', 7, 'u-2', 0),
        userMark('m-b', 'second', 8, 'u-2', 1),
        userMark('queued', 'not sent yet', 9, null, 0, 'toolu_9'),
      ],
      legacy: [liveEntry('old-1', 1), liveEntry('msg_1:0', 2)],
      live: [
        liveEntry('msg_3:0', p + 1),
        liveEntry('toolu_9', p + 2, {
          kind: 'tool_call',
          toolUseId: 'toolu_9',
          name: 'Bash',
          input: {},
          parentToolUseId: null,
          subagent: null,
          workflow: null,
          result: { text: 'live result', isError: false },
        }),
        liveEntry('msg_4:0', p + 3),
        liveEntry('lost', p + 4, { kind: 'notice', text: 'lost' }),
      ],
    });

    expect(entries.map((e) => e.id)).toEqual([
      'old-1',
      'u-1',
      'msg_1:0',
      'toolu_1',
      'perm',
      'msg_2:0',
      'turn',
      'after-turn',
      'cleared',
      'u-2',
      'm-b',
      'u-3',
      'msg_3:0',
      'toolu_9',
      'queued',
      'msg_4:0',
      'lost',
    ]);
    const byId = new Map(entries.map((e) => [e.id as string, e]));
    expect(byId.get('u-1')).toMatchObject({ text: 'hello', source: { agentId } });
    expect(byId.get('m-b')).toMatchObject({ text: 'second' });
    expect(byId.get('u-3')).toMatchObject({ kind: 'user_message', source: 'user' });
    expect(byId.get('toolu_1')).toMatchObject({ result: { text: 'ok' }, createdAt: at });
    expect(byId.get('toolu_9')).toMatchObject({ result: { text: 'live result' } });
    expect(byId.get('msg_3:0')?.seq).toBeLessThan(2 * SPAN + SPAN / 2);
    expect(byId.get('lost')?.seq).toBe(p + 4);
    expect(entriesAfter(entries, byId.get('turn')?.seq ?? 0, 2).map((e) => e.id)).toEqual([
      'after-turn',
      'cleared',
    ]);
  });

  it('keeps the texts of several messages that one string line carries', async () => {
    const file = await indexOf('s.jsonl', jsonl([userLine('a\n\nb', {}, 'u-1')]));
    const entries = mergeTranscript({
      agentId,
      bands: [{ ordinal: 1, file }],
      marks: [userMark('u-1', 'a', 1, 'u-1', 0), userMark('m-2', 'b', 2, 'u-1', 1)],
    });
    expect(entries.map((e) => [e.id, e.kind === 'user_message' ? e.text : ''])).toEqual([
      ['u-1', 'a'],
      ['m-2', 'b'],
    ]);
  });

  it('keeps images in the message that sent them, and shows unclaimed ones', async () => {
    const image = {
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'AA' },
    };
    const file = await indexOf(
      's.jsonl',
      jsonl([
        userLine([text('<board_item>'), image, text('Look'), text('next')], {}, 'u-1'),
        userLine([image, text('typed in Claude Code'), image], {}, 'u-2'),
      ]),
    );
    const entries = mergeTranscript({
      agentId,
      bands: [{ ordinal: 1, file }],
      marks: [
        { ...userMark('u-1', 'Look', 1, 'u-1', 0), ownText: true },
        userMark('m-2', '', 2, 'u-1', 3),
      ],
    });
    expect(entries.map((e) => [e.id, e.kind === 'user_message' ? e.text : ''])).toEqual([
      ['u-1', 'Look'],
      ['m-2', 'next'],
      ['u-2', '[image]\ntyped in Claude Code\n[image]'],
    ]);
  });

  it('places a mark whose anchor never lands by time, below every line written after it', async () => {
    const atTime = (line: Line, minute: number): Line => ({
      ...line,
      timestamp: `2026-01-02T03:${String(minute).padStart(2, '0')}:00.000Z`,
    });
    const lines = [
      atTime(assistantLine('msg_1', text('one')), 1),
      atTime(assistantLine('msg_2', text('two')), 2),
      atTime(assistantLine('msg_3', text('three')), 4),
    ];
    const lost = (id: string, seq: number) =>
      mark(
        {
          id: id as EntryId,
          agentId,
          createdAt: '2026-01-02T03:03:00.000Z' as Timestamp,
          kind: 'notice',
          text: id,
        },
        'never-written',
        seq,
      );
    // Many marks with nothing before them, past what the head once had room for.
    const heads = Array.from({ length: 70 }, (_, i) => notice(`head-${String(i)}`, null, 10 + i));
    const marks = [lost('lost', 1), ...heads];
    const file = await indexOf('s.jsonl', jsonl(lines.slice(0, 2)));
    const bands = [{ ordinal: 1, file }];
    const before = mergeTranscript({ agentId, bands, marks });
    expect(before.slice(-3).map((e) => e.id)).toEqual(['msg_1:0', 'msg_2:0', 'lost']);
    const lostSeq = before.at(-1)?.seq ?? Infinity;
    expect(lostSeq).toBeLessThan(2 * SPAN);

    await writeFile(file.path, jsonl(lines));
    await file.update();
    const after = mergeTranscript({ agentId, bands, marks });
    const seqs = after.map((e) => e.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(after.slice(-3).map((e) => e.id)).toEqual(['msg_2:0', 'lost', 'msg_3:0']);
    expect(after.find((e) => e.id === 'lost')?.seq).toBe(lostSeq);
    expect(after.at(-1)?.seq).toBeGreaterThan(lostSeq);
  });

  it('assigns provisional seqs that increase even when the clock does not', () => {
    const a = nextProvisionalSeq(0, 1_800_000_000_000);
    const b = nextProvisionalSeq(a, 1_700_000_000_000);
    expect(a).toBeGreaterThanOrEqual(PROVISIONAL_SEQ_MIN);
    expect(b).toBe(a + 1);
    expect(Number.isSafeInteger(nextProvisionalSeq(b, 4_000_000_000_000))).toBe(true);
  });
});

const must = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error('missing test value');
  return value;
};

/** Deterministic PRNG (mulberry32), so failures reproduce. */
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

interface Session {
  lines: Line[];
  /** Ids a mark may anchor to: entry ids and prompt uuids. */
  anchors: string[];
  userUuids: string[];
}

const randomSession = (rand: () => number, tag: string): Session => {
  const lines: Line[] = [];
  const anchors: string[] = [];
  const userUuids: string[] = [];
  const open: string[] = [];
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
  for (let i = 0, n = 5 + Math.floor(rand() * 30); i < n; i++) {
    const r = rand();
    if (r < 0.15) {
      const uuid = `${tag}-u${String(i)}`;
      const content =
        rand() < 0.5
          ? `prompt ${String(i)}`
          : [text('a'), text('b'), text('c')].slice(0, 1 + (i % 3));
      lines.push(userLine(content, {}, uuid));
      anchors.push(uuid);
      userUuids.push(uuid);
    } else if (r < 0.25) {
      lines.push(pick([...bookkeeping(), userLine('meta', { isMeta: true })]));
    } else if (r < 0.35 && open.length > 0) {
      lines.push(toolResultLine(must(open.shift()), 'out'.repeat(Math.floor(rand() * 50))));
    } else {
      const msg = `${tag}-msg${String(Math.floor(i / 3))}`;
      const kind = rand();
      if (kind < 0.3) {
        const id = `${tag}-toolu${String(i)}`;
        lines.push(assistantLine(msg, toolUse(id)));
        anchors.push(id);
        open.push(id);
      } else {
        const count = lines.filter(
          (l) => (l['message'] as { id?: string } | undefined)?.id === msg,
        ).length;
        lines.push(assistantLine(msg, kind < 0.5 ? thinking('t') : text(`text ${String(i)}`)));
        anchors.push(`${msg}:${String(count)}`);
      }
    }
  }
  return { lines, anchors, userUuids };
};

describe('transcript keys (property)', () => {
  it('are unique, ordered, banded and stable while files grow', async () => {
    for (let seed = 1; seed <= 40; seed++) {
      const rand = rng(seed);
      const sessions = Array.from({ length: 1 + Math.floor(rand() * 3) }, (_, i) =>
        randomSession(rand, `s${String(i + 1)}`),
      );
      const marks: TranscriptMark[] = [];
      for (let seq = 1, n = Math.floor(rand() * 15); seq <= n; seq++) {
        const ordinal = 1 + Math.floor(rand() * sessions.length);
        const session = must(sessions[ordinal - 1]);
        const r = rand();
        if (r < 0.25 && session.userUuids.length > 0) {
          const uuid = must(session.userUuids[Math.floor(rand() * session.userUuids.length)]);
          const taken = marks.filter((m) => m.claudeUuid === uuid).length;
          marks.push(userMark(taken ? `m${String(seq)}` : uuid, 'x', seq, uuid, taken, null));
        } else {
          const earlier = marks.map((m) => m.entry.id as string);
          const choices = [...session.anchors, ...earlier, 'nowhere'];
          const after = r < 0.35 ? null : must(choices[Math.floor(rand() * choices.length)]);
          marks.push(notice(`m${String(seq)}`, after, seq, ordinal));
        }
      }

      const paths = sessions.map((_, i) => join(dir, `${String(seed)}-${String(i)}.jsonl`));
      const full = sessions.map((s) => jsonl(s.lines));
      const cuts = full.map((f) => Math.floor(rand() * f.length));
      await Promise.all(paths.map((p, i) => writeFile(p, full[i]?.slice(0, cuts[i]) ?? '')));
      const indexes = paths.map((p) => new SessionFileIndex(p));
      const bands = indexes.map((file, i) => ({ ordinal: i + 1, file }));
      await Promise.all(indexes.map((x) => x.update()));
      // The live tail holds what the last session emitted but its file does not have yet.
      const last = must(indexes.at(-1));
      const live = must(sessions.at(-1))
        .anchors.filter((id) => !last.entry(id) && !last.userLine(id) && id.includes('msg'))
        .map((id, i) => liveEntry(id, PROVISIONAL_SEQ_MIN + i + 1));
      const before = mergeTranscript({ agentId, bands, marks, live });
      const markIds = new Set(marks.map((m) => m.entry.id as string));

      await Promise.all(paths.map((p, i) => writeFile(p, full[i] ?? '')));
      await Promise.all(indexes.map((x) => x.update()));
      const after = mergeTranscript({ agentId, bands, marks, live });

      const context = `seed ${String(seed)}`;
      const seqs = after.map((e) => e.seq);
      expect(new Set(seqs).size, context).toBe(seqs.length);
      expect(new Set(after.map((e) => e.id)).size, context).toBe(after.length);
      for (const seq of seqs) {
        expect(Number.isSafeInteger(seq) && seq > 0, context).toBe(true);
        expect(seq < PROVISIONAL_SEQ_MIN, context).toBe(true); // every live entry is on disk
      }

      // File order within a band, and every file item inside its own band.
      const bySeq = new Map(after.map((e) => [e.id as string, e.seq]));
      indexes.forEach((index, i) => {
        const items = [
          ...[...index.entries()].map((e) => ({ id: e.entry.id, o: e.lineOffset })),
          ...[...index.userLines()].map((l) => ({ id: l.uuid, o: l.lineOffset })),
        ].filter((x) => bySeq.has(x.id));
        items.sort((a, b) => a.o - b.o || (bySeq.get(a.id) ?? 0) - (bySeq.get(b.id) ?? 0));
        const keys = items.map((x) => bySeq.get(x.id) ?? 0);
        expect(keys, context).toEqual([...keys].sort((a, b) => a - b));
        for (const key of keys) expect(Math.floor(key / SPAN), context).toBe(i + 1);
      });

      // A mark anchored to a file item sits after that item and before the next line.
      for (const m of marks) {
        const anchor = m.afterEntryId;
        if (anchor === null || m.claudeUuid !== null) continue;
        const index = indexes.find((x) => x.entry(anchor) ?? x.userLine(anchor));
        if (!index) continue;
        const o = (index.entry(anchor) ?? index.userLine(anchor))?.lineOffset ?? 0;
        const ordinal = indexes.indexOf(index) + 1;
        const next = [...index.entries(), ...index.userLines()]
          .map((x) => x.lineOffset)
          .filter((x) => x > o);
        const seq = bySeq.get(m.entry.id) ?? 0;
        expect(seq, context).toBeGreaterThan(bySeq.get(anchor) ?? Infinity);
        if (next.length > 0) {
          expect(seq, context).toBeLessThan(ordinal * SPAN + Math.min(...next) + 1);
        }
      }

      // File items keep their keys as files grow. Marks may move: to their anchor or a later
      // line once it lands, and others then change rank; `agent.rekeyed` says so.
      for (const e of before) {
        if (e.seq >= PROVISIONAL_SEQ_MIN || markIds.has(e.id)) continue;
        expect(bySeq.get(e.id), `${context} ${e.id}`).toBe(e.seq);
      }

      // What the files add sorts after everything already read in its band, so a reader that
      // fetched up to there misses none of it. Head marks count with the band they head.
      const bandOf = (seq: number) => Math.floor((seq + 2 ** 32) / SPAN);
      const top = new Map<number, number>();
      for (const e of before) {
        if (e.seq < PROVISIONAL_SEQ_MIN) {
          top.set(bandOf(e.seq), Math.max(top.get(bandOf(e.seq)) ?? 0, e.seq));
        }
      }
      const seen = new Set(before.map((e) => e.id as string));
      for (const e of after) {
        if (seen.has(e.id)) continue;
        expect(e.seq, `${context} ${e.id}`).toBeGreaterThan(top.get(bandOf(e.seq)) ?? 0);
      }
    }
  });
});
