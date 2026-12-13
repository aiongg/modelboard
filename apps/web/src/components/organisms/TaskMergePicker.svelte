<script lang="ts">
  import type { TaskId } from '@modelboard/shared';
  import { rankMergeCandidates, type MergeCandidate } from '../../lib/core/taskMerge.ts';
  import Button from '../atoms/Button.svelte';
  import TextInput from '../atoms/TextInput.svelte';

  /**
   * Picks the task to merge this one into: a search over the project's open tasks, then one
   * confirm line.
   */
  interface Props {
    /** This task's key, `MD-39`. */
    sourceKey: string;
    candidates: readonly MergeCandidate[];
    onMerge: (into: TaskId) => void;
    onCancel: () => void;
  }

  let { sourceKey, candidates, onMerge, onCancel }: Props = $props();

  const SHOWN_MAX = 30;

  let query = $state('');
  let chosen = $state<MergeCandidate | null>(null);
  let input = $state<HTMLInputElement>();

  const shown = $derived(rankMergeCandidates(candidates, query, SHOWN_MAX));

  $effect(() => {
    input?.focus();
  });
</script>

<div class="picker">
  {#if chosen}
    <p class="confirm">
      Merge {sourceKey} into {chosen.key}? Its chats, cards and sub-tasks move there.
    </p>
    <div class="choices">
      <Button
        type="button"
        onclick={() => {
          chosen = null;
        }}
      >
        Back
      </Button>
      <Button
        type="button"
        variant="primary"
        onclick={() => {
          if (chosen) onMerge(chosen.id);
        }}
      >
        Merge
      </Button>
    </div>
  {:else}
    <TextInput
      bind:value={query}
      bind:element={input}
      placeholder="Search tasks by key or title"
      aria-label="Task to merge into"
      onkeydown={(event: KeyboardEvent) => {
        if (event.key === 'Enter' && shown[0]) {
          event.preventDefault();
          chosen = shown[0];
        } else if (event.key === 'Escape') {
          onCancel();
        }
      }}
    />
    <div class="list" role="listbox" aria-label="Open tasks of this project">
      {#each shown as candidate (candidate.id)}
        <button
          type="button"
          class="row"
          role="option"
          aria-selected="false"
          onclick={() => {
            chosen = candidate;
          }}
        >
          <span class="key">{candidate.key}</span>
          <span class="title">{candidate.title}</span>
        </button>
      {:else}
        <p class="empty">No open task matches.</p>
      {/each}
    </div>
  {/if}
</div>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
  }

  .list {
    display: flex;
    flex-direction: column;
    max-height: 320px;
    overflow-y: auto;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 36px;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .row:hover {
    background: var(--color-surface-hover);
  }

  @media (pointer: coarse) {
    .row {
      min-height: 48px;
    }
  }

  .key {
    flex: none;
    color: var(--color-ink-muted);
    font-variant-numeric: tabular-nums;
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .empty,
  .confirm {
    margin: 0;
    font-size: var(--text-sm);
  }

  .empty {
    color: var(--color-ink-muted);
  }

  .choices {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
