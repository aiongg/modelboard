<script lang="ts">
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import type { TaskId } from '@modelboard/shared';
  import Icon from '../atoms/Icon.svelte';
  import Markdown from '../atoms/Markdown.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import type { RailCatchupView } from '../types.ts';

  /**
   * "Since you were here": the task's catch-up text under a header with its age and a refresh
   * button. A refresh in progress shows a spinner and cannot be asked for again.
   */
  interface Props {
    view: RailCatchupView;
    linkTask: (key: string) => TaskId | null;
    onRefresh: () => void;
    onOpenTask: (id: TaskId) => void;
  }

  let { view, linkTask, onRefresh, onOpenTask }: Props = $props();
</script>

<section>
  <div class="head">
    <h3 class="heading">Since you were here</h3>
    {#if view.updated !== null}<span class="when">{view.updated}</span>{/if}
    <button
      type="button"
      class="refresh"
      aria-label="Refresh catch-up"
      disabled={view.refreshing}
      onclick={onRefresh}
    >
      {#if view.refreshing}<Spinner size={16} label="Refreshing" />{:else}<Icon
          icon={RefreshCw}
          size={16}
        />{/if}
    </button>
  </div>
  {#if view.note !== null}
    <p class="note" class:failed={view.failed}>{view.note}</p>
  {/if}
  {#if view.text !== ''}
    <div class="text"><Markdown source={view.text} {linkTask} {onOpenTask} /></div>
  {/if}
</section>

<style>
  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .heading {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .when {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .refresh {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: max(var(--control-size-sm), var(--touch-min, 0px));
    height: max(var(--control-size-sm), var(--touch-min, 0px));
    margin-left: auto;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    cursor: pointer;
  }

  .refresh:hover:not(:disabled) {
    background: var(--color-surface-hover);
    color: var(--color-ink);
  }

  .refresh:disabled {
    cursor: default;
  }

  .note {
    margin: 0 0 var(--space-1);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .note.failed {
    color: var(--color-danger);
  }

  .text {
    padding: 0 var(--space-1);
    font-size: var(--text-chat);
  }
</style>
