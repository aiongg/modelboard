<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';

  interface Props extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
    direction?: 'row' | 'column';
    children: Snippet;
  }

  let { direction = 'row', children, ...rest }: Props = $props();
</script>

<div {...rest} class="panel" class:column={direction === 'column'}>
  {@render children()}
</div>

<style>
  .panel {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-1);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface);
    box-shadow: var(--shadow-panel);
    pointer-events: auto;
  }

  .panel.column {
    flex-direction: column;
  }
</style>
