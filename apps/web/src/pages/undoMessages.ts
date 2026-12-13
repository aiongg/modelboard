import { isCanvasKind, type CanvasKind } from '@modelboard/shared';
import type { UndoTop } from '../lib/state/boardStore.svelte.ts';

const CLOSED: Record<CanvasKind, string> = {
  agent: 'Chat closed',
  note: 'Note deleted',
  github: 'GitHub window closed',
  file: 'File window closed',
  diff: 'Diff window closed',
};

/**
 * What the Undo chip says after the step, or null when it offers none: on large screens a
 * window the user just moved or resized is in plain sight.
 */
export const undoMessage = (top: UndoTop, compact: boolean): string | null => {
  switch (top.kind) {
    case 'close':
      return top.itemKind === null || !isCanvasKind(top.itemKind) ? null : CLOSED[top.itemKind];
    case 'tidy':
      return 'Windows tidied';
    case 'arrange':
      return 'Windows arranged by agent';
    case 'move':
      return compact ? 'Window moved' : null;
    case 'resize':
      return compact ? 'Window resized' : null;
  }
};
