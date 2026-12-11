<script lang="ts">
  import Folder from '@lucide/svelte/icons/folder';
  import Icon from '../atoms/Icon.svelte';

  interface Props {
    name: string;
    /** `~/…` path. */
    path: string;
    open: boolean;
    onSelect: () => void;
  }

  let { name, path, open, onSelect }: Props = $props();
</script>

<button type="button" class="row" onclick={onSelect}>
  <span class="icon"><Icon icon={Folder} size={16} /></span>
  <span class="text">
    <span class="name">{name}</span>
    <span class="path">{path}</span>
  </span>
  {#if open}<span class="open" title="Open as a tab">Open</span>{/if}
</button>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    min-height: 44px;
    padding: var(--space-1) var(--space-3);
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    text-align: left;
    cursor: pointer;
  }

  .row:hover {
    background: var(--color-surface-hover);
  }

  .icon {
    display: inline-grid;
    color: var(--color-ink-muted);
  }

  .text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }

  .name,
  .path {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .path {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .open {
    flex: none;
    padding: 1px var(--space-2);
    border-radius: var(--radius-pill);
    background: var(--color-accent-soft);
    color: var(--color-accent);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }
</style>
