import type { LucideProps } from '@lucide/svelte';
import type { Component } from 'svelte';
import type { Attachment } from 'svelte/attachments';

// Shared prop types live in .ts files: typed linting cannot see types exported from .svelte.

/** Any lucide icon component, e.g. `import StickyNote from '@lucide/svelte/icons/sticky-note'`. */
export type IconComponent = Component<LucideProps>;

export type StatusTone = 'idle' | 'ok' | 'busy' | 'warning' | 'danger';

/** A tool is data: the rail renders one button per definition. */
export interface ToolDefinition<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: IconComponent;
  /** Single key that activates the tool, e.g. 'N'. */
  readonly shortcut: string;
  /** `primary` tools are filled with the accent colour and set apart from the rest. */
  readonly variant?: 'primary';
}

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

/** A workspace as lists and tabs show it. */
export interface WorkspaceView {
  readonly id: string;
  /** Tab label or folder name. */
  readonly label: string;
  /** `~/…` path. */
  readonly path: string;
  readonly open: boolean;
  /** Link to the workspace's route, for middle-click and copy link. */
  readonly href: string;
}

/** What a board window hands to its content. */
export interface WindowControls {
  /** Attach to the title bar or grip: dragging it moves the window. */
  readonly dragHandle: Attachment<HTMLElement>;
  /** Moves the window by whole grid cells (keyboard moves) and saves it. */
  readonly nudge: (cellsX: number, cellsY: number) => void;
  /** True while the window is being moved. */
  readonly dragging: boolean;
}
