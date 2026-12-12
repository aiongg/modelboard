import {
  FILE_SIDEBAR_MIN_WIDTH,
  type DiffFile,
  type DiffFileResponse,
  type DiffSide,
} from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { diffFileDeleted, diffPane, sidebarLayout } from './fileViewer.ts';

const side = (text: string | null, flags: Partial<DiffSide> = {}): DiffSide => ({
  text,
  binary: false,
  tooLarge: false,
  ...flags,
});

const file = (status: DiffFile['status']): DiffFile => ({
  path: 'x.ts',
  oldPath: null,
  status,
  additions: 1,
  deletions: 1,
  binary: false,
});

const detail = (
  status: DiffFile['status'],
  original = side('a'),
  modified = side('b'),
): DiffFileResponse => ({ ok: true, file: file(status), original, modified, language: null });

describe('sidebarLayout', () => {
  const sidebar = { width: 300, open: true };

  it('docks the sidebar in wide viewers, leaving the code its room', () => {
    const layout = sidebarLayout({ viewerWidth: 700, sidebar, drawerOpen: false, dragWidth: 600 });
    expect(layout).toEqual({ narrow: false, docked: true, shows: true, width: 460 });
    const tiny = sidebarLayout({ viewerWidth: 0, sidebar, drawerOpen: false, dragWidth: 10 });
    expect(tiny.width).toBe(FILE_SIDEBAR_MIN_WIDTH);
  });

  it('shows a drawer in narrow viewers only while it is open', () => {
    const closed = sidebarLayout({ viewerWidth: 400, sidebar, drawerOpen: false, dragWidth: null });
    expect(closed).toMatchObject({ narrow: true, docked: false, shows: false });
    const open = sidebarLayout({ viewerWidth: 400, sidebar, drawerOpen: true, dragWidth: null });
    expect(open.shows).toBe(true);
  });
});

describe('diffPane', () => {
  it('prefers the answer, then the failure, then waits', () => {
    expect(diffPane(detail('M'), 'offline')).toMatchObject({ kind: 'diff', original: 'a' });
    expect(diffPane(detail('M', side(null, { binary: true })), null).kind).toBe('binary');
    expect(diffPane(detail('M', side('a'), side(null, { tooLarge: true })), null).kind).toBe(
      'tooLarge',
    );
    const failure: DiffFileResponse = { ok: false, reason: 'not_git', message: 'No repo' };
    expect(diffPane(failure, 'offline')).toEqual({ kind: 'failed', message: 'No repo' });
    expect(diffPane(null, 'offline')).toEqual({ kind: 'failed', message: 'offline' });
    expect(diffPane(null, null).kind).toBe('loading');
  });
});

describe('diffFileDeleted', () => {
  it('reads the diff, or the status list before the diff loads', () => {
    const changes = { ok: true as const, base: null, head: null, openable: true, truncated: false };
    expect(diffFileDeleted(detail('M'), { ...changes, files: [file('D')] }, 'x.ts')).toBe(false);
    expect(diffFileDeleted(null, { ...changes, files: [file('D')] }, 'x.ts')).toBe(true);
    expect(diffFileDeleted(null, null, 'x.ts')).toBe(false);
  });
});
