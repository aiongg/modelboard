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
  }

  let { icon, label, size = 'md', active = false, type = 'button', ...rest }: Props = $props();
</script>

<button
  {...rest}
  {type}
  class="icon-button"
  class:sm={size === 'sm'}
  class:active
  aria-label={label}
>
  <Icon {icon} size={size === 'sm' ? 16 : 20} />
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

  .icon-button.sm {
    width: var(--control-size-sm);
    height: var(--control-size-sm);
    border-radius: var(--radius-sm);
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

  .icon-button:disabled {
    opacity: 0.4;
    cursor: default;
    background: transparent;
  }
</style>
