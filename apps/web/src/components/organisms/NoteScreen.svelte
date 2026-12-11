<script lang="ts">
  import { opensField } from '../../lib/actions/keyboard.ts';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Trash from '@lucide/svelte/icons/trash-2';
  import type { NoteColor } from '@modelboard/shared';
  import { flushSync, untrack } from 'svelte';
  import { sourceOffsetAtPoint } from '../../lib/actions/noteCaret.ts';
  import { splitNoteTitle } from '../../lib/core/noteTitle.ts';
  import IconButton from '../atoms/IconButton.svelte';
  import type { NoteCaret } from '../atoms/noteEditor.ts';
  import ItemChip from '../molecules/ItemChip.svelte';
  import NoteColorPicker from '../molecules/NoteColorPicker.svelte';
  import NoteEditor from '../molecules/NoteEditor.svelte';
  import NoteMarkdown from '../molecules/NoteMarkdown.svelte';
  import { preloadNoteEditor } from '../molecules/noteEditorLoader.ts';
  import type { ItemChipView } from '../types.ts';

  interface Props {
    text: string;
    color: NoteColor;
    /** The agent the note came from; null when there is none or its window is gone. */
    source: ItemChipView | null;
    onOpenSource: () => void;
    onTextChange: (text: string) => void;
    onTextCommit: () => void;
    onColorChange: (color: NoteColor) => void;
    onBack: () => void;
    onDelete: () => void;
  }

  let {
    text,
    color,
    source,
    onOpenSource,
    onTextChange,
    onTextCommit,
    onColorChange,
    onBack,
    onDelete,
  }: Props = $props();

  // An empty note has nothing to read: it opens in the editor.
  let editing = $state(untrack(() => text === ''));
  let caret = $state<NoteCaret>('end');
  let body = $state<HTMLElement>();
  const parts = $derived(splitNoteTitle(text));

  preloadNoteEditor();

  function startEditing(at: NoteCaret) {
    caret = at;
    editing = true;
    // Focus inside this input event, or mobile browsers won't open the keyboard.
    flushSync();
  }

  function stopEditing() {
    editing = false;
    onTextCommit();
  }

  function onBodyClick(event: MouseEvent) {
    if (event.target instanceof Element && event.target.closest('a, button')) return;
    // Selecting text to copy it is not a request to edit.
    if (window.getSelection()?.isCollapsed === false) return;
    const offset = body
      ? sourceOffsetAtPoint(
          body,
          event.clientX,
          event.clientY,
          text,
          text.length - parts.body.length,
        )
      : null;
    startEditing(offset === null ? 'end' : { offset, clientY: event.clientY });
  }

  function onBodyKeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.target !== event.currentTarget) return;
    event.preventDefault();
    startEditing('end');
  }
</script>

<header class="header">
  <IconButton icon={ArrowLeft} label="Back to the board" size="sm" onclick={onBack} />
  <span class="title">{parts.title ?? 'Note'}</span>
  <NoteColorPicker {color} onPick={onColorChange} />
  <IconButton icon={Trash} label="Delete note" size="sm" onclick={onDelete} />
</header>
{#if source !== null}
  <div class="source"><ItemChip chip={source} onOpen={onOpenSource} /></div>
{/if}
{#if editing}
  <div class="editor">
    <NoteEditor {text} {caret} {onTextChange} onBlur={stopEditing} onEscape={stopEditing} />
  </div>
{:else}
  <div
    bind:this={body}
    class="body"
    role="button"
    data-primary-field
    tabindex="0"
    aria-label="Edit note"
    onclick={onBodyClick}
    onkeydown={onBodyKeydown}
    {@attach opensField(() => {
      startEditing('end');
    })}
  >
    <NoteMarkdown source={parts.body} empty={text === ''} />
  </div>
{/if}

<style>
  .header {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    height: var(--topbar-height);
    padding: 0 var(--space-2) 0 var(--space-1);
    border-bottom: 1px solid var(--note-grip-hover);
    color: var(--note-ink);
  }

  .header :global(.icon-button) {
    color: inherit;
  }

  .header :global(.icon-button:hover) {
    background: var(--note-grip-hover);
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    padding: 0 var(--space-1);
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* The chip in the note's own colours. */
  .source {
    flex: none;
    display: flex;
    min-width: 0;
    padding: var(--space-2) 20px 0;
    --item-chip-bg: var(--note-grip);
    --item-chip-ink: var(--note-ink);
  }

  .editor,
  .body {
    flex: 1;
    min-height: 0;
    color: var(--note-ink);
  }

  .editor {
    display: flex;
    flex-direction: column;
    --note-editor-padding: var(--space-4) 20px
      calc(var(--space-4) + var(--keyboard-safe-bottom, 0px));
  }

  .body {
    padding: var(--space-4) 20px calc(var(--space-4) + var(--keyboard-safe-bottom, 0px));
    font-size: var(--text-md);
    line-height: 1.6;
    overflow-y: auto;
    overscroll-behavior: contain;
    cursor: text;
  }
</style>
