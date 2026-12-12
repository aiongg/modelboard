<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  interface Props extends Omit<HTMLButtonAttributes, 'children'> {
    /** `success`, `warning`, `danger`: a state at a glance, e.g. what the next message costs. */
    tone?: 'neutral' | 'success' | 'warning' | 'danger';
    /** Shows the button pressed while its popover is open. */
    pressed?: boolean;
    /** Makes the chip an on/off toggle (a filter), shown pressed while on. */
    on?: boolean | undefined;
    children: Snippet;
  }

  let {
    tone = 'neutral',
    pressed = false,
    on,
    type = 'button',
    children,
    ...rest
  }: Props = $props();
</script>

<button
  {...rest}
  {type}
  class="chip"
  class:success={tone === 'success'}
  class:warning={tone === 'warning'}
  class:danger={tone === 'danger'}
  class:pressed={pressed || on === true}
  aria-expanded={on === undefined ? pressed : undefined}
  aria-pressed={on}
>
  {@render children()}
</button>

<style>
  .chip {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    max-width: 100%;
    height: 24px;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--color-surface-hover);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color var(--duration-fast) var(--ease-out);
  }

  /* The tap area grows to `--touch-min` where a surface sets it; the pill keeps its size. */
  .chip::after {
    content: '';
    position: absolute;
    inset: min(0px, (100% - var(--touch-min, 0px)) / 2);
  }

  .chip:hover,
  .chip.pressed {
    background: var(--color-surface-active);
    color: var(--color-ink);
  }

  .chip.success {
    background: var(--color-success-soft);
    color: var(--color-success);
  }

  .chip.warning {
    background: var(--color-warning-soft);
    color: var(--color-warning);
  }

  .chip.danger {
    background: var(--color-danger-soft);
    color: var(--color-danger);
  }

  .chip:disabled {
    cursor: default;
  }
</style>
