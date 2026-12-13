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
import {
  endsWithQuestion,
  PROTOCOL_REASON,
  QUESTION_REASON,
  TurnProtocol,
} from '../src/sessions/turn-protocol.ts';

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
  it('lets a turn that reported end, and summarises it', () => {
    const p = started();
    p.noteToolCall(hostToolName('report'), false);
    expect(p.checkStop(stop())).toEqual({ block: false });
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

  it('holds a turn without a protocol call once, then stalls it as no report', () => {
    const p = started();
    p.noteToolCall('Bash', false);
    // A failed report does not count.
    p.noteToolCall(hostToolName('report'), true);
    expect(p.checkStop(stop())).toEqual({ block: true, reason: PROTOCOL_REASON });
    expect(p.checkStop(stop('Still done.'))).toEqual({ block: false });
    expect(p.finish(ok)).toMatchObject({
      ended: 'none',
      stall: { reason: 'no_report' },
      lastText: 'Still done.',
    });
  });

  it('asks for ask() when a turn ends on a question in prose', () => {
    const p = started();
    p.noteToolCall(hostToolName('report'), false);
    expect(p.checkStop(stop('Shall I go on?'))).toEqual({ block: true, reason: QUESTION_REASON });
    expect(p.checkStop(stop('Shall I go on?'))).toEqual({ block: false });
    expect(p.finish(ok)).toMatchObject({ ended: 'report', stall: null, proseQuestion: true });

    const asked = started();
    asked.noteToolCall(hostToolName('ask'), false);
    expect(asked.checkStop(stop('Which one?'))).toEqual({ block: false });

    const neither = started();
    expect(neither.checkStop(stop('Which one?'))).toEqual({
      block: true,
      reason: `${PROTOCOL_REASON} ${QUESTION_REASON}`,
    });
  });

  it('judges a turn paused for background work when the session goes on', () => {
    const p = started();
    expect(p.checkStop(stop(null, true))).toEqual({ block: false });
    expect(p.finish(ok)).toBeNull();
    p.start('2026-12-13T10:05:00.000Z' as Timestamp, false);
    p.noteToolCall(hostToolName('report'), false);
    expect(p.checkStop(stop())).toEqual({ block: false });
    expect(p.finish(ok)).toMatchObject({ startedAt: at, ended: 'report' });
  });

  it('starts afresh when a prompt follows a paused turn', () => {
    const p = started();
    p.noteToolCall(hostToolName('report'), false);
    expect(p.checkStop(stop(null, true))).toEqual({ block: false });
    const later = '2026-12-13T10:05:00.000Z' as Timestamp;
    p.start(later, true);
    expect(p.checkStop(stop())).toEqual({ block: true, reason: PROTOCOL_REASON });
    expect(p.checkStop(stop())).toEqual({ block: false });
    expect(p.finish(ok)).toMatchObject({ startedAt: later, stall: { reason: 'no_report' } });
  });

  it('ends a turn that hands off even while background work runs', () => {
    const p = started();
    p.noteToolCall(hostToolName('handoff'), false);
    expect(p.checkStop(stop('Handed off.', true))).toEqual({ block: false });
    expect(p.finish(ok)).toMatchObject({ ended: 'handoff', stall: null });
  });

  it('names why a turn stalled: usage limit, error, denied permission; not an interrupt', () => {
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
    const denied = started();
    denied.noteDenied();
    expect(denied.finish(ok)?.stall).toMatchObject({ reason: 'permission_denied' });
    expect(started().finish({ error: null, interrupted: true })?.stall).toBeNull();
  });
});

describe('endsWithQuestion', () => {
  it('looks at the end of the last paragraph only', () => {
    expect(endsWithQuestion('Done.\n\nShould I deploy?')).toBe(true);
    expect(endsWithQuestion('Should I deploy? **Yes?**')).toBe(true);
    expect(endsWithQuestion('Why? Because.\n\nDeployed.')).toBe(false);
    expect(endsWithQuestion('```\nx?\n```')).toBe(false);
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
