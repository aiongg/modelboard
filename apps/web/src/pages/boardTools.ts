import StickyNote from '@lucide/svelte/icons/sticky-note';
import type { ToolDefinition } from '../components/types.ts';

export type BoardToolId = 'note';

/** The tool rail, top to bottom. Adding a tool = an entry here + its action in BoardPage. */
export const BOARD_TOOLS: readonly ToolDefinition<BoardToolId>[] = [
  { id: 'note', label: 'Note', icon: StickyNote, shortcut: 'N' },
];
