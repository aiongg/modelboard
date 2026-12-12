import type { ItemKind } from '@modelboard/shared';
import type { UndoTop } from '../lib/state/boardStore.svelte.ts';

const CLOSED: Record<ItemKind, string> = {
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
      return top.itemKind === null ? null : CLOSED[top.itemKind];
    case 'tidy':
      return 'Windows tidied';
    case 'arrange':
      return 'Windows arranged by agent';
    case 'screens':
      return 'Windows arranged into screens';
    case 'layout':
      return 'Screen layout changed';
    case 'move':
      return compact ? 'Window moved' : null;
    case 'resize':
      return compact ? 'Window resized' : null;
  }
};
