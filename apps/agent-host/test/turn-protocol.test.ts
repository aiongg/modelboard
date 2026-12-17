import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostToolName } from '@modelboard/shared';
import type { Timestamp, WorkerStreamMessage } from '@modelboard/shared';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { readLocalSettings, settingsWithoutHooks } from '../src/runtime/local-settings.ts';
import { HostChannel } from '../src/worker/host-channel.ts';
import {
  approvalAsk,
  questionAnswers,
  questionAsk,
  userQuestions,
} from '../src/sessions/task-asks.ts';
import { closeReminder, TurnProtocol } from '../src/sessions/turn-protocol.ts';

const at = '2026-12-13T10:00:00.000Z' as Timestamp;
const ok = { error: null, interrupted: false };
const stop = (text: string | null = 'Done.', wakingWork = false) => ({
  lastAssistantMessage: text,
  wakingWork,
});
const started = (): TurnProtocol => {
  const p = new TurnProtocol();
  p.start(at, true);
  return p;
};

describe('TurnProtocol', () => {
  it('lets every turn end, and summarises it with its last protocol call', async () => {
    const p = started();
    p.noteToolCall(hostToolName('report'), false);
    expect(await p.checkStop(stop())).toEqual({ block: false });
    expect(p.finish(ok)).toEqual({
      kind: 'turn_ended',
      startedAt: at,
      ended: 'report',
      stall: null,
      lastText: 'Done.',
      proseQuestion: false,
      interrupted: false,
    });
    expect(p.finish(ok)).toBeNull();
  });

  it('ends a turn without a protocol call, or on a question, without a stall', async () => {
    const p = started();
    p.noteToolCall('Bash', false);
    // A failed call does not count.
    p.noteToolCall(hostToolName('close'), true);
    expect(await p.checkStop(stop('Shall I deploy?'))).toEqual({ block: false });
    expect(p.finish(ok)).toMatchObject({
      ended: 'none',
      stall: null,
      lastText: 'Shall I deploy?',
      proseQuestion: false,
    });
  });

  it('judges a turn paused for background work when the session goes on', async () => {
    const p = started();
    expect(await p.checkStop(stop(null, true))).toEqual({ block: false });
    expect(p.finish(ok)).toBeNull();
    p.start('2026-12-13T10:05:00.000Z' as Timestamp, false);
    expect(await p.checkStop(stop())).toEqual({ block: false });
    expect(p.finish(ok)).toMatchObject({ startedAt: at, ended: 'none', stall: null });
  });

  it('starts afresh when a prompt follows a paused turn', async () => {
    const p = started();
    p.noteToolCall(hostToolName('close'), false);
    expect(await p.checkStop(stop(null, true))).toEqual({ block: false });
    const later = '2026-12-13T10:05:00.000Z' as Timestamp;
    p.start(later, true);
    await p.checkStop(stop());
    expect(p.finish(ok)).toMatchObject({ startedAt: later, ended: 'none' });
  });

  it('ends a turn that hands off even while background work runs', async () => {
    const p = started();
    p.noteToolCall(hostToolName('handoff'), false);
    expect(await p.checkStop(stop('Handed off.', true))).toEqual({ block: false });
    expect(p.finish(ok)).toMatchObject({ ended: 'handoff', stall: null });
  });

  it('names why a turn stalled: usage limit or error; not an interrupt', () => {
    const limited = started();
    limited.noteLimit('2026-12-13T15:00:00.000Z' as Timestamp);
    expect(limited.finish({ error: 'API Error', interrupted: false })?.stall).toEqual({
      reason: 'usage_limit',
      detail: 'API Error',
      resetsAt: '2026-12-13T15:00:00.000Z',
    });
    expect(
      started().finish({ error: "You've hit your limit · resets 3pm", interrupted: false })?.stall,
    ).toMatchObject({ reason: 'usage_limit', resetsAt: null });
    expect(started().finish({ error: 'boom', interrupted: false })?.stall).toMatchObject({
      reason: 'error',
      detail: 'boom',
    });
    expect(started().finish({ error: null, interrupted: true })?.stall).toBeNull();
  });
});

describe('TurnProtocol close reminder', () => {
  const subtask = (key: string | null = 'MB-40.39') => {
    let checks = 0;
    const p = new TurnProtocol(() => {
      checks += 1;
      return Promise.resolve(key);
    });
    p.start(at, true);
    return { p, checks: () => checks };
  };
  const reminded = { block: true, reason: closeReminder('MB-40.39') };

  it('holds the first sub-task turn that ends with its task open, and no later one', async () => {
    const { p, checks } = subtask();
    expect(await p.checkStop(stop('Merged and deployed.'))).toEqual(reminded);
    expect(await p.checkStop({ ...stop('Waiting on the owner.'), stopHookActive: true })).toEqual({
      block: false,
    });
    expect(p.finish(ok)).toMatchObject({ ended: 'none', lastText: 'Waiting on the owner.' });
    p.start('2026-12-13T10:05:00.000Z' as Timestamp, true);
    expect(await p.checkStop(stop())).toEqual({ block: false });
    expect(checks()).toBe(1);
  });

  it('reminds after a turn the task did not need it, and not when reminded before', async () => {
    let key: string | null = null;
    const p = new TurnProtocol(() => Promise.resolve(key));
    p.start(at, true);
    expect(await p.checkStop(stop())).toEqual({ block: false });
    p.finish(ok);
    key = 'MB-40.39';
    p.start('2026-12-13T10:05:00.000Z' as Timestamp, true);
    expect(await p.checkStop(stop())).toEqual(reminded);

    const restarted = new TurnProtocol(
      () => Promise.resolve('MB-40.39'),
      () => Promise.resolve(true),
    );
    restarted.start(at, true);
    expect(await restarted.checkStop(stop())).toEqual({ block: false });
  });

  it('lets the turn end when it closed, handed off or asked, or work still runs', async () => {
    for (const call of ['close', 'handoff', 'ask']) {
      const { p, checks } = subtask();
      p.noteToolCall(hostToolName(call), false);
      expect(await p.checkStop(stop())).toEqual({ block: false });
      expect(checks()).toBe(0);
    }
    const shell = subtask();
    expect(await shell.p.checkStop({ ...stop(), backgroundWork: true })).toEqual({ block: false });
    const agent = subtask();
    expect(await agent.p.checkStop(stop('Started a subagent.', true))).toEqual({ block: false });
  });

  it('lets the turn end when the task is closed, top-level or waits on an ask', async () => {
    const { p, checks } = subtask(null);
    expect(await p.checkStop(stop())).toEqual({ block: false });
    expect(checks()).toBe(1);
    expect(await started().checkStop(stop())).toEqual({ block: false });
  });
});

describe('task asks', () => {
  it('maps AskUserQuestion to a question ask and its answer back', () => {
    const input = {
      questions: [
        {
          question: 'Which library?',
          header: 'Library',
          options: [
            { label: 'date-fns', description: 'small' },
            { label: 'luxon', description: 'zones' },
          ],
          multiSelect: false,
        },
      ],
    };
    const questions = userQuestions(input);
    if (!questions) throw new Error('not parsed');
    expect(questionAsk(questions)).toEqual({
      askKind: 'question',
      text: 'Which library?',
      options: [
        { id: '1', label: 'date-fns', consequence: 'small' },
        { id: '2', label: 'luxon', consequence: 'zones' },
      ],
    });
    expect(questionAnswers(questions, { optionId: '2', text: '' })).toEqual({
      'Which library?': 'luxon',
    });
    expect(questionAnswers(questions, { optionId: null, text: 'neither' })).toEqual({
      'Which library?': 'neither',
    });
    expect(userQuestions({ questions: 'x' })).toBeNull();
  });

  it('shows a permission request as an approval', () => {
    const content = approvalAsk({
      toolName: 'Bash',
      input: { command: 'rm -rf build' },
      title: 'Claude wants to run rm -rf build',
      reason: 'Deletes files',
      toolUseId: null,
      subagentId: null,
      signal: new AbortController().signal,
    });
    expect(content.askKind).toBe('approval');
    expect(content.text).toContain('Claude wants to run rm -rf build\n\nDeletes files');
    expect(content.options.map((o) => o.id)).toEqual(['allow', 'deny']);
  });
});

describe('local settings without hooks', () => {
  it('keeps everything but the hooks, and reads CLAUDE.local.md', async () => {
    expect(settingsWithoutHooks('{"hooks":{"Stop":[]}}')).toBeNull();
    expect(settingsWithoutHooks('not json')).toBeNull();
    const dir = mkdtempSync(join(tmpdir(), 'modelboard-local-'));
    try {
      mkdirSync(join(dir, '.claude'));
      writeFileSync(
        join(dir, '.claude', 'settings.local.json'),
        JSON.stringify({
          hooks: { Stop: [] },
          enabledPlugins: { 'x@y': true },
          sandbox: { enabled: true },
        }),
      );
      writeFileSync(join(dir, 'CLAUDE.local.md'), 'Ports: 8000\n@notes/deploy.md\n');
      mkdirSync(join(dir, 'notes'));
      writeFileSync(join(dir, 'notes', 'deploy.md'), 'Deploy with make ship.');
      const local = await readLocalSettings(dir);
      expect(local.settings).toEqual({ sandbox: { enabled: true } });
      expect(local.instructions).toContain(`Contents of ${join(dir, 'CLAUDE.local.md')}`);
      expect(local.instructions).toContain('Ports: 8000\nDeploy with make ship.');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('HostChannel task signals', () => {
  it('keeps signals while no host listens and sends them, in order, to the next', () => {
    const channel = new HostChannel({ logger: pino({ level: 'silent' }) });
    channel.sendTask({ kind: 'turn_started' });
    channel.sendTask({ kind: 'compacted', trigger: 'auto' });
    const got: WorkerStreamMessage[] = [];
    channel.subscribe({ send: (m) => got.push(m) });
    channel.sendTask({ kind: 'turn_started' });
    expect(got).toEqual([
      { type: 'task', signal: { kind: 'turn_started' } },
      { type: 'task', signal: { kind: 'compacted', trigger: 'auto' } },
      { type: 'task', signal: { kind: 'turn_started' } },
    ]);
  });
});
