<script lang="ts">
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import type { IconComponent } from '../types.ts';
  import Icon from './Icon.svelte';

  interface Props extends Omit<HTMLButtonAttributes, 'children' | 'aria-label'> {
    icon: IconComponent;
    /** Accessible name; icon-only buttons have no visible text. */
    label: string;
    size?: 'sm' | 'md';
    /** Shows the button as the active choice (e.g. the current tool). */
    active?: boolean;
    /** Draws the icon filled in. */
    filled?: boolean;
    /** `primary`: filled with the accent colour, for the main action of a group. */
    variant?: 'ghost' | 'primary';
    /** Marks the button with a small warning dot. */
    dot?: boolean;
  }

  let {
    icon,
    label,
    size = 'md',
    active = false,
    filled = false,
    variant = 'ghost',
    dot = false,
    type = 'button',
    ...rest
  }: Props = $props();
</script>

<button
  {...rest}
  {type}
  class="icon-button"
  class:sm={size === 'sm'}
  class:active
  class:primary={variant === 'primary'}
  class:dot
  aria-label={label}
>
  <Icon {icon} {filled} size={size === 'sm' ? 16 : 20} />
</button>

<style>
  .icon-button {
    display: inline-grid;
    place-items: center;
    width: var(--control-size);
    height: var(--control-size);
    padding: 0;
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--color-ink);
    cursor: pointer;
    transition:
      background-color var(--duration-fast) var(--ease-out),
      color var(--duration-fast) var(--ease-out);
  }

  .icon-button.dot {
    position: relative;
  }

  .icon-button.dot::after {
    content: '';
    position: absolute;
    top: 20%;
    right: 20%;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--color-warning);
  }

  .icon-button.sm {
    width: var(--control-size-sm);
    height: var(--control-size-sm);
    border-radius: var(--radius-sm);
  }

  .icon-button {
    min-width: var(--touch-min, 0px);
    min-height: var(--touch-min, 0px);
  }

  .icon-button:hover {
    background: var(--color-surface-hover);
  }

  .icon-button:active {
    background: var(--color-surface-active);
  }

  .icon-button.active {
    background: var(--color-accent-soft);
    color: var(--color-accent);
  }

  .icon-button.primary {
    background: var(--color-accent);
    color: var(--color-ink-inverse);
  }

  .icon-button.primary:hover {
    background: var(--color-accent-hover);
  }

  .icon-button:disabled {
    opacity: 0.4;
    cursor: default;
    background: transparent;
  }
</style>
