<script lang="ts">
  import StickyNoteIcon from '@lucide/svelte/icons/sticky-note';
  import type { NoteColor } from '@modelboard/shared';
  import { tap } from '../../lib/actions/tap.ts';
  import { splitNoteTitle } from '../../lib/core/noteTitle.ts';
  import Icon from '../atoms/Icon.svelte';
  import ItemChip from '../molecules/ItemChip.svelte';
  import NoteMarkdown from '../molecules/NoteMarkdown.svelte';
  import { preloadNoteEditor } from '../molecules/noteEditorLoader.ts';
  import type { ItemChipView, WindowControls } from '../types.ts';

  interface Props {
    text: string;
    color: NoteColor;
    /** The agent the note came from; null when there is none or its window is gone. */
    source: ItemChipView | null;
    /** From the `BoardWindow` around the note. */
    controls: WindowControls;
    /** A tap (not a drag): open the note full screen. */
    onOpen: () => void;
  }

  let { text, color, source, controls, onOpen }: Props = $props();

  const parts = $derived(splitNoteTitle(text));

  // A tap opens the note full screen, where its editor has to be ready.
  preloadNoteEditor();
</script>

<!-- A tap anywhere opens the note; a drag pans the board. -->
<article
  class="preview"
  class:dragging={controls.dragging}
  style:--note-bg="var(--note-{color})"
  aria-label="Sticky note: {parts.title ?? 'Note'}"
  {@attach tap(onOpen)}
>
  <div class="content">
    <header class="header">
      <span class="handle"><Icon icon={StickyNoteIcon} size={16} /></span>
      <span class="title">{parts.title ?? 'Note'}</span>
    </header>
    {#if source !== null}
      <div class="source"><ItemChip chip={source} /></div>
    {/if}
    <div class="body">
      <NoteMarkdown source={parts.body} empty={text === ''} />
    </div>
  </div>
  <button type="button" class="open" onclick={onOpen}>Open note</button>
</article>

<style>
  .preview {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-window);
    background: var(--note-bg, var(--note-yellow));
    color: var(--note-ink);
    box-shadow: var(--shadow-note);
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
  }

  .preview.dragging {
    box-shadow: var(--shadow-note-lifted);
  }

  .content {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    zoom: var(--board-preview-zoom);
  }

  .header {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    height: var(--window-header-height);
    padding: 0 var(--space-1) 0 var(--space-2);
    border-bottom: 1px solid var(--note-grip-hover);
  }

  .handle {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 26px;
    height: 26px;
    border-radius: var(--radius-sm);
    background: var(--note-grip);
  }

  .title {
    min-width: 0;
    overflow: hidden;
    padding: 0 var(--space-1);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* The chip in the note's own colours. */
  .source {
    flex: none;
    display: flex;
    min-width: 0;
    padding: var(--space-1) var(--space-3) 0;
    --item-chip-bg: var(--note-grip);
    --item-chip-ink: var(--note-ink);
  }

  /* Links are for the full-screen note: a tap here only opens it. */
  .body {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    padding: var(--space-4) 20px;
    font-size: var(--text-md);
    line-height: 1.6;
    pointer-events: none;
  }

  /* For keyboard and screen-reader users; pointers tap anywhere on the preview. */
  .open {
    position: absolute;
    bottom: var(--space-2);
    right: var(--space-2);
    opacity: 0;
    pointer-events: none;
  }

  .open:focus-visible {
    opacity: 1;
  }
</style>
