<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import Dialog from '../atoms/Dialog.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import HistoryResultCard from '../molecules/HistoryResultCard.svelte';
  import type { HistoryGroupView } from '../types.ts';

  interface Props {
    open: boolean;
    /** null while the machine answers. */
    groups: readonly HistoryGroupView[] | null;
    error: string | null;
    /** Opens a conversation (its key) at a hit (its key), or at its start (null). */
    onOpen: (key: string, hit: string | null) => void;
    onClose: () => void;
  }

  let { open, groups, error, onOpen, onClose }: Props = $props();
</script>

<Dialog {open} {onClose} label="Similar conversations" placement="wide">
  <div class="sheet">
    <header class="header">
      <h2 class="title">Similar conversations</h2>
      <IconButton icon={X} label="Close" onclick={onClose} />
    </header>
    <div class="list" data-scroll-region>
      {#if error}
        <p class="status" role="alert">{error}</p>
      {:else if groups === null}
        <p class="status"><Spinner size={14} /> Looking…</p>
      {:else if groups.length === 0}
        <p class="status">Nothing close.</p>
      {:else}
        {#each groups as group (group.key)}
          <HistoryResultCard
            {group}
            onOpen={(hit: string | null) => {
              onOpen(group.key, hit);
            }}
          />
        {/each}
      {/if}
    </div>
  </div>
</Dialog>

<style>
  .sheet {
    display: flex;
    flex-direction: column;
    max-height: min(80dvh, 720px);
  }

  .header {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-2) var(--space-2) var(--space-4);
  }

  .title {
    flex: 1;
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-height: 0;
    padding: 0 var(--space-4) var(--space-4);
    overflow-y: auto;
  }

  .status {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }
</style>
