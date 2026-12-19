<script lang="ts">
  import Clock from '@lucide/svelte/icons/clock';
  import Folder from '@lucide/svelte/icons/folder';
  import type { NavView } from '../../lib/core/projectTree.ts';
  import Icon from '../atoms/Icon.svelte';

  /** The side nav's Folders | Recent switch, between the pinned rows and the lists. */
  interface Props {
    value: NavView;
    onChange: (view: NavView) => void;
    /** Finger-sized segments. */
    touch?: boolean;
  }

  let { value, onChange, touch = false }: Props = $props();

  const segments = [
    { view: 'folders', label: 'Folders', icon: Folder },
    { view: 'recent', label: 'Recent', icon: Clock },
  ] as const;
</script>

<div class="switch" class:touch role="group" aria-label="Show">
  {#each segments as segment (segment.view)}
    <button
      type="button"
      class="segment"
      aria-pressed={value === segment.view}
      onclick={() => {
        onChange(segment.view);
      }}
    >
      <Icon icon={segment.icon} size={14} />{segment.label}
    </button>
  {/each}
</div>

<style>
  .switch {
    display: flex;
    flex: none;
    gap: 2px;
    margin: var(--space-1) var(--space-1) var(--space-2);
    padding: 3px;
    border-radius: var(--radius-md);
    background: var(--color-surface-hover);
  }

  .segment {
    display: inline-flex;
    flex: 1 1 0;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 28px;
    border: 0;
    border-radius: calc(var(--radius-md) - 3px);
    background: transparent;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    cursor: pointer;
  }

  .touch .segment {
    height: 36px;
  }

  .segment:hover {
    color: var(--color-ink);
  }

  .segment[aria-pressed='true'] {
    background: var(--color-surface);
    color: var(--color-ink);
    box-shadow: 0 1px 3px rgb(20 20 25 / 0.14);
  }
</style>
