<script lang="ts">
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import SquareCheck from '@lucide/svelte/icons/square-check';
  import Square from '@lucide/svelte/icons/square';
  import Icon from '../atoms/Icon.svelte';
  import Markdown from '../atoms/Markdown.svelte';
  import type { HistoryChunkView } from '../types.ts';

  interface Props {
    chunk: HistoryChunkView;
    onSimilar: () => void;
    /** Adds the chunk to the selection handed to a new chat, or starts one. */
    onSelect: () => void;
  }

  let { chunk, onSimilar, onSelect }: Props = $props();

  /** The opened hit's chunk comes into view once, under the reader's header. */
  const reveal = (node: HTMLElement) => {
    if (chunk.hit) node.scrollIntoView({ block: 'start' });
  };
</script>

<section
  class="chunk"
  class:hit={chunk.hit}
  class:selected={chunk.selected}
  aria-label={`Part ${String(chunk.seq + 1)}`}
  {@attach reveal}
>
  <div class="bar">
    <span class="when">#{chunk.seq + 1}{chunk.time === '' ? '' : ` · ${chunk.time}`}</span>
    <button type="button" class="action" onclick={onSimilar} title="Conversations about this">
      <Icon icon={Sparkles} size={14} />
      Similar
    </button>
    <button type="button" class="action" aria-pressed={chunk.selected} onclick={onSelect}>
      <Icon icon={chunk.selected ? SquareCheck : Square} size={14} />
      Select
    </button>
  </div>
  {#each chunk.messages as message, index (index)}
    <div class={['message', message.role ?? 'unknown', message.cont && 'cont']}>
      {#if !message.cont}<span class="role">{message.label}</span>{/if}
      {#if message.role === 'owner'}
        <p class="plain">{message.text}</p>
      {:else}
        <div class="rich"><Markdown source={message.text} /></div>
      {/if}
    </div>
  {/each}
  {#if chunk.tools.length > 0}
    <p class="tools">{chunk.tools.join(' · ')}</p>
  {/if}
</section>

<style>
  .chunk {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-4) var(--space-4);
    border-left: 3px solid transparent;
    scroll-margin-top: var(--space-2);
  }

  .hit {
    border-left-color: var(--color-accent);
    background: var(--color-accent-soft);
  }

  .selected {
    border-left-color: var(--color-success);
    background: var(--color-success-soft);
  }

  .bar {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .when {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono);
  }

  .action {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-height: 36px;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .action:hover,
  .action[aria-pressed='true'] {
    background: var(--color-surface-hover);
    color: var(--color-ink);
  }

  .message {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-width: 0;
    font-size: var(--text-chat);
    line-height: 1.55;
  }

  .cont {
    margin-top: calc(-1 * var(--space-2));
  }

  .role {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .owner .role {
    color: var(--color-accent);
  }

  .claude .role {
    color: var(--color-ink-muted);
  }

  .brief .role,
  .agent .role {
    color: var(--color-busy);
  }

  .plain {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-lg);
    background: var(--color-bubble);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  .brief .rich,
  .agent .rich {
    padding-left: var(--space-3);
    border-left: 2px solid var(--color-busy-soft);
  }

  .rich {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .tools {
    margin: 0;
    color: var(--color-ink-muted);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }
</style>
