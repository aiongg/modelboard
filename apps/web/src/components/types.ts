import type { LucideProps } from '@lucide/svelte';
import type { Component } from 'svelte';

// Shared prop types live in .ts files: typed linting cannot see types exported from .svelte.

/** Any lucide icon component, e.g. `import StickyNote from '@lucide/svelte/icons/sticky-note'`. */
export type IconComponent = Component<LucideProps>;

export type StatusTone = 'ok' | 'busy' | 'warning' | 'danger';

/** A tool is data: the rail renders one button per definition. */
export interface ToolDefinition<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: IconComponent;
  /** Single key that activates the tool, e.g. 'N'. */
  readonly shortcut: string;
}
