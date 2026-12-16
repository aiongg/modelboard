import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WorkerStreamMessage, WorkerTaskSignal } from '@modelboard/shared';
import { pino } from 'pino';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { HostChannel } from '../src/worker/host-channel.ts';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mb-hc-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const setup = () => {
  const outbox: WorkerTaskSignal[] = [];
  const modeFile = join(dir, 'runner-mode');
  const channel = new HostChannel({
    logger: pino({ level: 'silent' }),
    outbox: {
      modeFile,
      append: async (signal) => {
        await Promise.resolve();
        outbox.push(signal);
      },
    },
  });
  const stream: WorkerStreamMessage[] = [];
  return { channel, outbox, stream, modeFile };
};

it('sends task signals over the stream until the mode file appears, then through the outbox, queued ones first', async () => {
  const { channel, outbox, stream, modeFile } = setup();
  channel.sendTask({ kind: 'turn_started' });
  channel.sendTask({ kind: 'compacted', trigger: 'auto' });
  expect(outbox).toEqual([]);

  // A worker started before the move: the file appears while it runs.
  writeFileSync(modeFile, '');
  channel.sendTask({ kind: 'compacted', trigger: 'manual' });
  await channel.flush();
  expect(outbox.map((s) => s.kind)).toEqual(['turn_started', 'compacted', 'compacted']);
  expect(outbox.at(-1)).toEqual({ kind: 'compacted', trigger: 'manual' });

  // A host that subscribes later hears no signal twice.
  channel.subscribe({ send: (m) => stream.push(m) });
  expect(stream).toEqual([]);
});

it('keeps sending over the stream with no mode file', () => {
  const { channel, outbox, stream } = setup();
  channel.subscribe({ send: (m) => stream.push(m) });
  channel.sendTask({ kind: 'turn_started' });
  expect(stream).toEqual([{ type: 'task', signal: { kind: 'turn_started' } }]);
  expect(outbox).toEqual([]);
});
