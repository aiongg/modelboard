<script lang="ts">
  import FileCode from '@lucide/svelte/icons/file-code';
  import FileDiff from '@lucide/svelte/icons/file-diff';
  import Reply from '@lucide/svelte/icons/reply';
  import StickyNote from '@lucide/svelte/icons/sticky-note';
  import X from '@lucide/svelte/icons/x';
  import type { Component } from 'svelte';
  import { quoteLabel, type QuoteSource } from '../../lib/core/quotes.ts';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';

  interface Props {
    source: QuoteSource;
    text: string;
    /** Shows ✕, which takes the quote out of the draft. */
    onRemove?: (() => void) | undefined;
  }

  let { source, text, onRemove }: Props = $props();

  const ICONS: Record<QuoteSource['kind'], Component> = {
    message: Reply,
    file: FileCode,
    diff: FileDiff,
    resource: StickyNote,
  };
</script>

<figure class="quote" class:removable={onRemove !== undefined}>
  <figcaption class="source">
    <Icon icon={ICONS[source.kind]} size={12} />
    <span class="label">{quoteLabel(source)}</span>
  </figcaption>
  {#if text !== ''}<blockquote class="text">{text}</blockquote>{/if}
  {#if onRemove}
    <span class="remove">
      <IconButton
        icon={X}
        label="Remove quote"
        size="sm"
        onpointerdown={(event: PointerEvent) => {
          // The field being typed in keeps the focus, and the phone its keyboard.
          event.preventDefault();
        }}
        onclick={onRemove}
      />
    </span>
  {/if}
</figure>

<style>
  .quote {
    position: relative;
    min-width: 0;
    margin: 0;
    padding: var(--space-1) var(--space-2);
    border-left: 3px solid var(--color-accent);
    border-radius: var(--radius-sm);
    background: var(--quote-bg, var(--color-surface-hover));
    font-size: var(--text-sm);
    line-height: 1.4;
    text-align: left;
    white-space: normal;
  }

  .removable {
    padding-right: calc(var(--control-size-sm) + var(--space-1));
  }

  .source {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    margin-bottom: 2px;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .text {
    display: -webkit-box;
    margin: 0;
    overflow: hidden;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }

  .remove {
    position: absolute;
    top: 0;
    right: 0;
    color: var(--color-ink-muted);
  }
</style>
