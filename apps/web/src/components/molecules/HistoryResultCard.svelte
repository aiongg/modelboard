<script lang="ts">
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import Icon from '../atoms/Icon.svelte';
  import type { HistoryGroupView } from '../types.ts';
  import HighlightedSnippet from './HighlightedSnippet.svelte';

  interface Props {
    group: HistoryGroupView;
    /** Opens the conversation at a hit's chunk (its key), or at its start (null). */
    onOpen: (hit: string | null) => void;
    /** Shows conversations near a hit in meaning; absent where that makes no sense. */
    onSimilar?: ((hit: string) => void) | undefined;
  }

  let { group, onOpen, onSimilar }: Props = $props();
</script>

<article class="card">
  <button
    type="button"
    class="head"
    onclick={() => {
      onOpen(null);
    }}
  >
    <span class="title">{group.title}</span>
    {#if group.facts.length > 0}
      <span class="facts">
        {#each group.facts as fact, index (index)}<span class="fact">{fact}</span>{/each}
      </span>
    {/if}
  </button>
  {#each group.hits as hit (hit.key)}
    <div class="hit">
      <button
        type="button"
        class="snippet"
        onclick={() => {
          onOpen(hit.key);
        }}
      >
        {#if hit.agent}<span class="agent">{hit.agent}</span>{/if}
        <HighlightedSnippet runs={hit.runs} />
      </button>
      {#if onSimilar}
        <button
          type="button"
          class="similar"
          title="Conversations about the same thing"
          onclick={() => {
            onSimilar(hit.key);
          }}
        >
          <Icon icon={Sparkles} size={14} />
          Similar
        </button>
      {/if}
    </div>
  {/each}
</article>

<style>
  .card {
    display: flex;
    flex: none;
    flex-direction: column;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface);
    overflow: hidden;
  }

  button {
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .head {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--space-3) var(--space-3) var(--space-2);
  }

  .head:hover,
  .snippet:hover {
    background: var(--color-surface-hover);
  }

  .title {
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
    overflow-wrap: anywhere;
  }

  .facts {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .fact:not(:last-child)::after {
    content: '·';
    margin-left: var(--space-2);
  }

  .hit {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--color-border);
  }

  .snippet {
    padding: var(--space-2) var(--space-3);
    font-size: var(--text-sm);
    line-height: 1.5;
  }

  .agent {
    display: block;
    color: var(--color-ink-muted);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }

  .similar {
    display: inline-flex;
    align-self: flex-start;
    align-items: center;
    gap: var(--space-1);
    min-height: 36px;
    margin: 0 var(--space-1) var(--space-1);
    padding: 0 var(--space-2);
    border-radius: var(--radius-sm);
    color: var(--color-accent);
    font-size: var(--text-xs);
  }

  .similar:hover {
    background: var(--color-accent-soft);
  }
</style>
