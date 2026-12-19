<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Maximize2 from '@lucide/svelte/icons/maximize-2';
  import Pin from '@lucide/svelte/icons/pin';
  import PinOff from '@lucide/svelte/icons/pin-off';
  import QuoteIcon from '@lucide/svelte/icons/quote';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
  import { NOTE_COLORS, type NoteColor } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import { quoteSourceAttr } from '../../lib/actions/quoteSelection.ts';
  import { splitNoteTitle } from '../../lib/core/noteTitle.ts';
  import IconButton from '../atoms/IconButton.svelte';
  import type { MenuRow, RailNoteView } from '../types.ts';
  import NoteEditor from './NoteEditor.svelte';
  import NoteMarkdown from './NoteMarkdown.svelte';
  import OverflowMenu from './OverflowMenu.svelte';

  /**
   * One of a task's notes in its colour: the title, who changed it last and when, a menu
   * (colour, pin, open large, quote, delete), and its Markdown, read-only. A note the owner is
   * writing (just added, or the brief before its task starts) opens in the note editor.
   */
  interface Props {
    note: RailNoteView;
    /** Opens in the editor, e.g. a note just added. */
    editing?: boolean;
    /** Fills the view: the large view over the task. */
    large?: boolean;
    /** Small screens: the menu opens as a sheet. */
    compact?: boolean;
    onTextChange?: ((text: string) => void) | undefined;
    /** The editor closed: what was typed goes now. */
    onTextCommit?: (() => void) | undefined;
    onColor: (color: NoteColor) => void;
    onPin: (pinned: boolean) => void;
    /** Absent: no "Open large" in the menu. */
    onOpenLarge?: (() => void) | undefined;
    /** Quotes the whole note into the task's chat; absent: no "Quote" in the menu. */
    onQuote?: (() => void) | undefined;
    /** Absent: the note can't be deleted here (the brief). */
    onDelete?: (() => void) | undefined;
    /** The large view's close button; absent: none. */
    onClose?: (() => void) | undefined;
  }

  let {
    note,
    editing: startEditing = false,
    large = false,
    compact = false,
    onTextChange,
    onTextCommit,
    onColor,
    onPin,
    onOpenLarge,
    onQuote,
    onDelete,
    onClose,
  }: Props = $props();

  let editing = $state(untrack(() => startEditing && !note.locked && onTextChange !== undefined));

  const parts = $derived(splitNoteTitle(note.text));
  const title = $derived(parts.title ?? (note.brief ? 'Brief' : 'Note'));

  function stopEditing() {
    if (!editing) return;
    editing = false;
    onTextCommit?.();
  }

  const menuRows = $derived.by((): MenuRow[] => {
    const rows: MenuRow[] = [
      note.pinned
        ? {
            id: 'pin',
            label: 'Unpin',
            icon: PinOff,
            onSelect: () => {
              onPin(false);
            },
          }
        : {
            id: 'pin',
            label: 'Pin',
            icon: Pin,
            onSelect: () => {
              onPin(true);
            },
          },
    ];
    if (onOpenLarge)
      rows.push({ id: 'large', label: 'Open large', icon: Maximize2, onSelect: onOpenLarge });
    if (onQuote) rows.push({ id: 'quote', label: 'Quote', icon: QuoteIcon, onSelect: onQuote });
    if (onDelete) rows.push({ id: 'delete', label: 'Delete', icon: Trash2, onSelect: onDelete });
    return rows;
  });
</script>

{#snippet swatches(close: () => void)}
  <div class="swatches" role="group" aria-label="Note colour">
    {#each NOTE_COLORS as option (option)}
      <button
        type="button"
        class="swatch"
        style:background="var(--note-{option})"
        aria-label={option}
        aria-pressed={option === note.color}
        onclick={() => {
          close();
          if (option !== note.color) onColor(option);
        }}
      ></button>
    {/each}
  </div>
{/snippet}

<section
  class="sticky"
  class:editing
  class:large
  style:--note-bg="var(--note-{note.color})"
  data-note={note.id}
>
  <div class="head">
    <div class="label">
      <span class="title">{title}</span>
      <span class="by">{editing ? 'editing' : `${note.who} · ${note.when}`}</span>
    </div>
    <span class="tools">
      {#if editing}
        <IconButton icon={Check} label="Done" size="sm" onclick={stopEditing} />
      {:else}
        <OverflowMenu
          label="Note menu"
          icon={Ellipsis}
          rows={menuRows}
          header={swatches}
          sheet={compact}
          width="240px"
        />
      {/if}
      {#if onClose}
        <IconButton icon={X} label="Close note" size="sm" onclick={onClose} />
      {/if}
    </span>
  </div>
  {#if editing && onTextChange}
    <div class="editor">
      <NoteEditor
        text={note.text}
        {onTextChange}
        onBlur={stopEditing}
        onEscape={stopEditing}
      />
    </div>
  {:else}
    <div class="body" data-quote-source={quoteSourceAttr({ kind: 'resource', id: note.id, title })}>
      <NoteMarkdown source={parts.body} empty={note.text === ''} />
    </div>
  {/if}
</section>

<style>
  .sticky {
    border-radius: var(--radius-md);
    background: var(--note-bg, var(--note-yellow));
    color: var(--note-ink);
    box-shadow: var(--shadow-note);
    transition: box-shadow var(--duration-medium) var(--ease-out);
  }

  /* A white note on a white panel needs an edge. */
  .sticky:not(.large) {
    border: 1px solid var(--note-grip);
  }

  .sticky.editing {
    box-shadow:
      0 0 0 2px var(--color-accent),
      var(--shadow-note);
  }

  .sticky.large {
    display: flex;
    flex-direction: column;
    min-height: 100%;
    border-radius: 0;
    box-shadow: none;
  }

  .head {
    --label-pad: 6px;
    --title-lh: 1.3;
    display: flex;
    flex: none;
    align-items: flex-start;
    gap: var(--space-2);
    min-height: 38px;
    padding: 0 var(--space-1) 0 var(--space-3);
    border-bottom: 1px solid var(--note-grip-hover);
  }

  .label {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    padding: var(--label-pad) 0;
  }

  .title {
    font-weight: 600;
    line-height: var(--title-lh);
    overflow-wrap: anywhere;
  }

  .by {
    font-size: var(--text-sm);
    line-height: 1.3;
    opacity: 0.65;
  }

  /* A band as tall as the title's first line: the buttons centre on it however many lines the
     title wraps to, even where touch targets make them taller than the band. */
  .tools {
    display: inline-flex;
    flex: none;
    align-items: center;
    height: calc(2 * var(--label-pad) + var(--title-lh) * 1em);
  }

  .tools :global(.icon-button) {
    color: inherit;
    opacity: 0.65;
  }

  .tools :global(.icon-button:hover) {
    background: var(--note-grip-hover);
    opacity: 1;
  }

  .body {
    padding: var(--space-2) var(--space-3) var(--space-3);
    font-size: var(--text-chat);
  }

  .large .body {
    flex: 1;
    padding: var(--space-4) var(--space-5);
  }

  .editor {
    display: flex;
    flex-direction: column;
    min-height: 160px;
    font-size: var(--text-chat);
    --note-editor-padding: var(--space-2) var(--space-3) var(--space-3);
  }

  .swatches {
    display: flex;
    gap: var(--space-2);
    padding: var(--space-2);
  }

  .swatch {
    width: 28px;
    height: 28px;
    padding: 0;
    border: 1px solid var(--color-border-strong);
    border-radius: 50%;
    cursor: pointer;
  }

  .swatch[aria-pressed='true'] {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
</style>
