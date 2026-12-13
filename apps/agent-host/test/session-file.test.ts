import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { appendFile, mkdtemp, rename, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EntryContent } from '../src/runtime/agent-runtime.ts';
import { SdkNormalizer } from '../src/runtime/normalize.ts';
import { SessionFileIndex } from '../src/runtime/session-file.ts';
import {
  assistantLine,
  bookkeeping,
  jsonl,
  queuedCommandLine,
  text,
  thinking,
  toolResultLine,
  toolUse,
  userLine,
  type Line,
} from './session-fixtures.ts';

let dir: string;
let path: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'session-file-'));
  path = join(dir, 'session.jsonl');
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const ids = (index: SessionFileIndex) => [...index.entries()].map((e) => e.entry.id);

type Step =
  | { kind: 'assistant'; id: string; block: Record<string, unknown> }
  | { kind: 'result'; toolUseId: string; content: unknown; isError?: boolean };

const TURN: Step[] = [
  { kind: 'assistant', id: 'msg_1', block: thinking('Hm') },
  { kind: 'assistant', id: 'msg_1', block: text('Looking') },
  { kind: 'assistant', id: 'msg_1', block: toolUse('toolu_1') },
  { kind: 'assistant', id: 'msg_1', block: toolUse('toolu_2', 'Read', { path: 'a' }) },
  { kind: 'result', toolUseId: 'toolu_2', content: [text('file a')] },
  { kind: 'result', toolUseId: 'toolu_1', content: 'boom', isError: true },
  { kind: 'assistant', id: 'msg_2', block: text('') },
  { kind: 'assistant', id: 'msg_2', block: text('Done') },
];

const liveMessage = (step: Step): SDKMessage =>
  (step.kind === 'assistant'
    ? {
        type: 'assistant',
        session_id: 's',
        parent_tool_use_id: null,
        message: { id: step.id, role: 'assistant', content: [step.block] },
      }
    : {
        type: 'user',
        session_id: 's',
        parent_tool_use_id: null,
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: step.toolUseId,
              content: step.content,
              is_error: step.isError ?? false,
            },
          ],
        },
      }) as unknown as SDKMessage;

const fileLine = (step: Step): Line =>
  step.kind === 'assistant'
    ? assistantLine(step.id, step.block)
    : toolResultLine(step.toolUseId, step.content, step.isError);

describe('SessionFileIndex', () => {
  it('produces the same entries from a file as from the live messages', async () => {
    const live = new SdkNormalizer(() => 'x');
    const liveEntries = new Map<string, EntryContent>();
    for (const step of TURN) {
      for (const o of live.push(liveMessage(step))) {
        if (o.type === 'entry') liveEntries.set(o.entry.id, o.entry);
      }
    }
    await writeFile(path, jsonl([...bookkeeping(), ...TURN.map(fileLine)]));
    const index = new SessionFileIndex(path);
    await index.update();
    expect(ids(index)).toEqual([...liveEntries.keys()]);
    expect([...index.entries()].map((e) => e.entry)).toEqual([...liveEntries.values()]);
    expect(index.entry('toolu_1')?.entry).toMatchObject({
      result: { text: 'boom', isError: true },
    });
    expect(index.lastEntryId).toBe('msg_2:1');
  });

  it('keeps prompts the user sent and hides the lines Claude Code adds', async () => {
    const lines = [
      userLine('plain prompt', {}, 'u-plain'),
      userLine('from the board', { origin: { kind: 'human' } }, 'u-human'),
      userLine([text('first'), text('second')], {}, 'u-batch'),
      userLine('<system-reminder>x</system-reminder>', { isMeta: true }, 'u-meta'),
      userLine('<task-notification/>', { origin: { kind: 'task-notification' } }, 'u-task'),
      userLine('hi from a peer', { origin: { kind: 'peer' }, isMeta: true }, 'u-peer'),
      userLine([text('[Request interrupted by user]')], {}, 'u-int'),
      userLine(
        '<command-message>review</command-message>\n<command-name>/review</command-name>\n' +
          '<command-args>main</command-args>',
        {},
        'u-cmd',
      ),
      userLine('Summary of the conversation so far', { isCompactSummary: true }, 'u-sum'),
      { type: 'system', subtype: 'compact_boundary', uuid: 's-1', content: 'Compacted' },
      // Taken in by a running turn: keyed by the prompt's uuid, not the line's.
      queuedCommandLine('u-mid', [text('while you work')], 'a-1'),
      {
        ...queuedCommandLine('u-note', '<task-notification/>', 'a-2'),
        attachment: { type: 'queued_command', commandMode: 'task-notification', source_uuid: 'x' },
      },
    ];
    await writeFile(path, jsonl(lines));
    const index = new SessionFileIndex(path);
    await index.update();
    const userLines = [...index.userLines()];
    expect(userLines.map((l) => [l.uuid, l.blocks, l.isString, l.midTurn])).toEqual([
      ['u-plain', ['plain prompt'], true, false],
      ['u-human', ['from the board'], true, false],
      ['u-batch', ['first', 'second'], false, false],
      ['u-cmd', ['/review main'], true, false],
      ['u-mid', ['while you work'], false, true],
    ]);
    expect([...index.compactions()].map((c) => c.uuid)).toEqual(['u-sum']);
    expect(index.lastEntryId).toBe('u-mid');
  });

  it('reads only appended bytes, carries a partial line, and rereads a replaced file', async () => {
    const first = jsonl([userLine('one', {}, 'u-1'), assistantLine('msg_1', text('A'))]);
    await writeFile(path, first);
    const index = new SessionFileIndex(path);
    expect(await index.update()).toEqual({
      exists: true,
      reset: false,
      bytesRead: Buffer.byteLength(first),
      linesParsed: 2,
    });

    // A line arrives in two writes: nothing is indexed until its newline is there.
    const next = jsonl([assistantLine('msg_1', toolUse('toolu_1'))]);
    const cut = Math.floor(next.length / 2);
    await appendFile(path, next.slice(0, cut));
    expect(await index.update()).toMatchObject({ bytesRead: cut, linesParsed: 0 });
    expect(ids(index)).toEqual(['msg_1:0']);
    await appendFile(path, next.slice(cut));
    expect(await index.update()).toMatchObject({ bytesRead: next.length - cut, linesParsed: 1 });
    expect(ids(index)).toEqual(['msg_1:0', 'toolu_1']);
    expect(index.entry('toolu_1')?.lineOffset).toBe(Buffer.byteLength(first));
    expect(await index.update()).toMatchObject({ bytesRead: 0, linesParsed: 0 });

    // Shrunk: read again from the start.
    await truncate(path, Buffer.byteLength(first));
    expect(await index.update()).toMatchObject({ reset: true, linesParsed: 2 });
    expect(ids(index)).toEqual(['msg_1:0']);

    // Replaced by another file of a larger size.
    const other = join(dir, 'other.jsonl');
    await writeFile(other, jsonl([assistantLine('msg_9', text('B')), userLine('two', {}, 'u-2')]));
    await rename(other, path);
    expect(await index.update()).toMatchObject({ reset: true, linesParsed: 2 });
    expect(ids(index)).toEqual(['msg_9:0']);
    expect([...index.userLines()].map((l) => l.uuid)).toEqual(['u-2']);

    // Removed: empty, and indexed afresh when it comes back.
    await rm(path);
    expect(await index.update()).toEqual({
      exists: false,
      reset: true,
      bytesRead: 0,
      linesParsed: 0,
    });
    expect(ids(index)).toEqual([]);
  });

  it('skips corrupt lines and warns once per file', async () => {
    const warnings: unknown[] = [];
    const logger = { warn: (obj: unknown) => warnings.push(obj) };
    await writeFile(
      path,
      '{"uuid":"broken\n' +
        jsonl([assistantLine('msg_1', text('A'))]) +
        '{"uuid": not json}\n' +
        jsonl([assistantLine('msg_1', text('B'))]),
    );
    const index = new SessionFileIndex(path, logger);
    await index.update();
    expect(ids(index)).toEqual(['msg_1:0', 'msg_1:1']);
    expect(warnings).toHaveLength(1);
  });

  it('serialises concurrent updates', async () => {
    await writeFile(path, jsonl([assistantLine('msg_1', text('A'))]));
    const index = new SessionFileIndex(path);
    const [a, b] = await Promise.all([index.update(), index.update()]);
    expect(a.linesParsed + b.linesParsed).toBe(1);
    expect(ids(index)).toEqual(['msg_1:0']);
  });
});
