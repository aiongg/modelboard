<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  interface Props extends Omit<HTMLButtonAttributes, 'children'> {
    variant?: 'ghost' | 'primary';
    children: Snippet;
  }

  let { variant = 'ghost', type = 'button', children, ...rest }: Props = $props();
</script>

<button {...rest} {type} class="button" class:primary={variant === 'primary'}>
  {@render children()}
</button>

<style>
  .button {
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
</style>
