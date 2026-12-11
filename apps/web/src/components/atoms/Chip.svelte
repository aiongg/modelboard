<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';

  interface Props extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
    tone?: 'neutral' | 'accent';
    children: Snippet;
  }

  let { tone = 'neutral', children, ...rest }: Props = $props();
</script>

<span {...rest} class="chip" class:accent={tone === 'accent'}>{@render children()}</span>

<style>
  .chip {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    height: 22px;
    padding: 0 var(--space-2);
    border-radius: var(--radius-pill);
    background: var(--color-surface-hover);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    white-space: nowrap;
  }

  .chip.accent {
    background: var(--color-accent-soft);
    color: var(--color-accent);
  }
</style>
