import { describe, expect, it } from 'vitest';
import type { WorkflowAgent, WorkflowProgress } from '@modelboard/shared';
import {
  gridLayout,
  gridWidth,
  phaseStartsOpen,
  shortLabels,
  workflowDuration,
  workflowOutcome,
} from './workflow.ts';

describe('gridLayout', () => {
  it('keeps a small run on one row when it fits', () => {
    expect(gridLayout([3], 200)).toEqual({ rows: 1, box: 8, shown: [3], hidden: 0 });
    expect(gridLayout([3], null)).toEqual({ rows: 1, box: 8, shown: [3], hidden: 0 });
  });

  it('adds rows as the width narrows', () => {
    expect(gridLayout([40], 400).rows).toBe(2);
    // 2 rows need 20 columns (198px); 3 rows need 14 (138px).
    expect(gridLayout([40], 150)).toEqual({ rows: 3, box: 8, shown: [40], hidden: 0 });
  });

  it('shrinks the boxes, then cuts the run, never growing past the width', () => {
    const wide = gridLayout([343], 1280);
    expect(wide).toEqual({ rows: 3, box: 8, shown: [343], hidden: 0 });

    const desktop = gridLayout([343], 600);
    expect(desktop).toMatchObject({ rows: 6, box: 8, hidden: 0 });

    // 6 rows of 8px boxes need 578px; 7 rows of 6px boxes need 390px.
    expect(gridLayout([343], 450)).toMatchObject({ rows: 7, box: 6, hidden: 0 });

    const phone = gridLayout([343], 190);
    expect(phone).toMatchObject({ rows: 7, box: 6 });
    expect(phone.hidden).toBeGreaterThan(0);
    expect((phone.shown[0] ?? 0) + phone.hidden).toBe(343);
    expect(gridWidth(phone.shown, 7, 6)).toBeLessThanOrEqual(190);
  });

  it('fits several phases with their gaps, cutting from the last', () => {
    const sizes = [19, 300, 24];
    const fit = gridLayout(sizes, 700);
    expect(fit.hidden).toBe(0);
    expect(gridWidth(sizes, fit.rows, fit.box)).toBeLessThanOrEqual(700);
    expect(gridWidth(sizes, fit.rows - 1, fit.box)).toBeGreaterThan(700);

    const cut = gridLayout(sizes, 200);
    expect(cut.shown[0]).toBe(19);
    expect(cut.shown[2]).toBe(0);
    expect(cut.shown.reduce((a, b) => a + b, 0) + cut.hidden).toBe(343);
    expect(gridWidth(cut.shown, cut.rows, cut.box)).toBeLessThanOrEqual(200);
  });
});

describe('shortLabels', () => {
  it('drops a shared prefix that ends in a colon', () => {
    expect(shortLabels(['extract:b000a', 'extract:b000b', 'extract:b101a'])).toEqual([
      'b000a',
      'b000b',
      'b101a',
    ]);
    expect(shortLabels(['pairmerge:b157'])).toEqual(['b157']);
  });

  it('keeps labels with no shared prefix, or one without a colon', () => {
    expect(shortLabels(['extract:a', 'merge:b'])).toEqual(['extract:a', 'merge:b']);
    expect(shortLabels(['review-a', 'review-b'])).toEqual(['review-a', 'review-b']);
    expect(shortLabels(['x:', 'x:a'])).toEqual(['x:', 'x:a']);
    expect(shortLabels([])).toEqual([]);
  });
});

describe('phaseStartsOpen', () => {
  const agent = (state: WorkflowAgent['state']): WorkflowAgent => ({
    label: 'a',
    phase: 'P',
    state,
    toolCalls: 0,
    startedAt: null,
    durationMs: null,
    outcome: null,
  });

  it('opens a running phase or one with a failure, folds a finished or waiting one', () => {
    expect(phaseStartsOpen([agent('done'), agent('working'), agent('waiting')])).toBe(true);
    expect(phaseStartsOpen([agent('done'), agent('failed')])).toBe(true);
    expect(phaseStartsOpen([agent('done'), agent('done')])).toBe(false);
    expect(phaseStartsOpen([agent('waiting')])).toBe(false);
  });
});

describe('workflowOutcome', () => {
  const run = (...states: WorkflowAgent['state'][]): WorkflowProgress => ({
    phases: [],
    agents: states.map((state, i) => ({
      label: `a${i}`,
      phase: null,
      state,
      toolCalls: 1,
      startedAt: 1_000 + i * 1_000,
      durationMs: state === 'done' ? 60_000 : null,
      outcome: null,
    })),
    omitted: 0,
  });
  const started = { text: 'started', isError: false };

  it('runs while live progress comes in or the call waits in a running turn', () => {
    expect(workflowOutcome({ result: started, workflow: null }, run('working'), false)).toBe(
      'running',
    );
    expect(workflowOutcome({ result: null, workflow: null }, null, true)).toBe('running');
  });

  it('is done, failed or stopped once its final progress is stored', () => {
    expect(workflowOutcome({ result: started, workflow: run('done', 'done') }, null, false)).toBe(
      'done',
    );
    expect(workflowOutcome({ result: started, workflow: run('done', 'failed') }, null, true)).toBe(
      'failed',
    );
    // Stopped by hand: agents left waiting or working, none failed.
    const stopped = run('done', 'working', 'waiting');
    expect(workflowOutcome({ result: started, workflow: stopped }, null, false)).toBe('stopped');
    const error = { text: 'script error', isError: true };
    expect(workflowOutcome({ result: error, workflow: null }, null, false)).toBe('failed');
    expect(workflowOutcome({ result: null, workflow: null }, null, false)).toBe('stopped');
  });

  it('measures the run from its first start to its last end', () => {
    expect(workflowDuration(run('done', 'done'))).toBe(61_000);
    expect(workflowDuration({ phases: [], agents: [], omitted: 0 })).toBeNull();
  });
});
