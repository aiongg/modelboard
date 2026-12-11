<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import X from '@lucide/svelte/icons/x';
  import type { Snippet } from 'svelte';
  import IconButton from '../atoms/IconButton.svelte';

  interface Props {
    /** Filling a small screen: a back control instead of a close one. */
    compact: boolean;
    onClose: () => void;
    /** The settings sections. */
    children: Snippet;
  }

  let { compact, onClose, children }: Props = $props();
</script>

<header class="header" class:compact>
  {#if compact}
    <IconButton icon={ArrowLeft} label="Back to the board" size="sm" onclick={onClose} />
  {/if}
  <h1 class="title">Settings</h1>
  {#if !compact}
    <IconButton icon={X} label="Close settings" size="sm" onclick={onClose} />
  {/if}
</header>
<div class="sections">{@render children()}</div>

<style>
  .header {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--space-2);
    height: var(--topbar-height);
    padding: 0 var(--space-2) 0 var(--space-4);
    border-bottom: 1px solid var(--color-border);
  }

  .header.compact {
    padding-left: var(--space-2);
  }

  .title {
    flex: 1;
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }

  .sections {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    flex: 1;
    min-height: 0;
    padding: var(--space-4) var(--space-4) calc(var(--space-4) + var(--keyboard-safe-bottom, 0px));
    overflow-y: auto;
  }
</style>
