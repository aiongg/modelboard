<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  interface Props extends Omit<HTMLButtonAttributes, 'children'> {
    variant?: 'ghost' | 'primary' | 'outline';
    size?: 'md' | 'lg';
    children: Snippet;
  }

  let { variant = 'ghost', size = 'md', type = 'button', children, ...rest }: Props = $props();
</script>

<button
  {...rest}
  {type}
  class="button"
  class:primary={variant === 'primary'}
  class:outline={variant === 'outline'}
  class:lg={size === 'lg'}
>
  {@render children()}
</button>

<style>
  .button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    min-height: var(--control-size-sm);
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    transition: background-color var(--duration-fast) var(--ease-out);
  }

  .button:hover {
    background: var(--color-surface-hover);
  }

  .button:active {
    background: var(--color-surface-active);
  }

  .button.primary {
    background: var(--color-accent);
    color: var(--color-ink-inverse);
  }

  .button.primary:hover {
    background: var(--color-accent-hover);
  }

  .button.outline {
    box-shadow: inset 0 0 0 1px var(--color-border);
  }

  .button.lg {
    min-height: var(--control-size);
    padding: 0 var(--space-4);
    border-radius: var(--radius-md);
    font-size: var(--text-md);
  }

  .button:disabled {
    opacity: 0.5;
    cursor: default;
  }
</style>
