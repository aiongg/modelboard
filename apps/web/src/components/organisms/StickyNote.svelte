<script lang="ts">
  import { opensField } from '../../lib/actions/keyboard.ts';
  import StickyNoteIcon from '@lucide/svelte/icons/sticky-note';
  import { flushSync, tick, untrack } from 'svelte';
  import Trash from '@lucide/svelte/icons/trash-2';
  import type { NoteColor } from '@modelboard/shared';
  import { sourceOffsetAtPoint } from '../../lib/actions/noteCaret.ts';
  import { splitNoteTitle } from '../../lib/core/noteTitle.ts';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import type { NoteCaret } from '../atoms/noteEditor.ts';
  import ItemChip from '../molecules/ItemChip.svelte';
  import NoteColorPicker from '../molecules/NoteColorPicker.svelte';
  import NoteEditor from '../molecules/NoteEditor.svelte';
  import NoteMarkdown from '../molecules/NoteMarkdown.svelte';
  import { preloadNoteEditor } from '../molecules/noteEditorLoader.ts';
  import type { ItemChipView, WindowControls } from '../types.ts';
  import MaximizeButton from '../molecules/MaximizeButton.svelte';

  interface Props {
    text: string;
    color: NoteColor;
    /** The agent the note came from; null when there is none or its window is gone. */
    source?: ItemChipView | null;
    onOpenSource?: () => void;
    /** From the `BoardWindow` around the note. */
    controls: WindowControls;
    /** Focus the text as soon as the note mounts (a freshly created note). */
    autoFocus?: boolean;
    onTextChange: (text: string) => void;
    onTextCommit: () => void;
    onColorChange: (color: NoteColor) => void;
    onDelete: () => void;
  }

  let {
    text,
    color,
    source = null,
    onOpenSource,
    controls,
    autoFocus = false,
    onTextChange,
    onTextCommit,
    onColorChange,
    onDelete,
  }: Props = $props();

  // A note opens in the editor when it is created; otherwise it shows the rendered text.
  let editing = $state(untrack(() => autoFocus));
  let caret = $state<NoteCaret>('end');
  const parts = $derived(splitNoteTitle(text));
  let pressedAt = 0;
  let activatedAt = 0;
  let body = $state<HTMLElement>();
  // Where the rendered text was scrolled to, kept while the editor replaces it.
  let bodyScroll = 0;

  // Records when the window became active, to tell a click on an already-active note from the
  // click that activated it (the window activates on pointerdown, before the click).
  $effect(() => {
    if (controls.active) activatedAt = performance.now();
  });

  preloadNoteEditor();

  function onBodyPointerdown(event: PointerEvent) {
    pressedAt = event.timeStamp;
  }

  function onBodyClick(event: MouseEvent) {
    if (event.target instanceof Element && event.target.closest('a, button')) return;
    // Selecting text to copy it is not a request to edit.
    if (window.getSelection()?.isCollapsed === false) return;
    // The first click only activates the window, so that its text can be scrolled.
    const wasActive = controls.active && activatedAt < pressedAt;
    // An empty note has nothing to read: one click starts writing.
    if (text !== '' && !wasActive) return;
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

  function startEditing(at: NoteCaret) {
    bodyScroll = body?.scrollTop ?? 0;
    caret = at;
    editing = true;
    // Focus inside this input event, or touch screens won't open the keyboard.
    flushSync();
  }

  function stopEditing() {
    editing = false;
    onTextCommit();
  }

  async function onEscape() {
    stopEditing();
    // Keep the keyboard on the note: arrows scroll it, Enter edits again.
    await tick();
    body?.focus({ preventScroll: true });
    if (body) body.scrollTop = bodyScroll;
  }

  const ARROWS: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };

  function onHandleKeydown(event: KeyboardEvent) {
    const move = ARROWS[event.key];
    if (!move) return;
    event.preventDefault();
    const step = event.shiftKey ? 4 : 1;
    controls.nudge(move[0] * step, move[1] * step);
  }
</script>

<article
  class="note"
  class:dragging={controls.dragging}
  class:active={controls.active}
  style:--note-bg="var(--note-{color})"
  aria-label="Sticky note"
>
  <header class="header" data-pan-ignore {@attach controls.dragHandle}>
    <button
      type="button"
      class="handle"
      aria-label="Move note (drag, or use the arrow keys)"
      onkeydown={onHandleKeydown}
    >
      <Icon icon={StickyNoteIcon} size={16} />
    </button>
    <span class="title">{parts.title ?? 'Note'}</span>
    <span class="actions" data-drag-ignore>
      {#if controls.active}
        <NoteColorPicker {color} onPick={onColorChange} />
      {/if}
      <MaximizeButton maximize={controls.maximize} />
      <IconButton icon={Trash} label="Delete note" size="sm" onclick={onDelete} />
    </span>
  </header>
  {#if source !== null}
    <div class="source" data-pan-ignore data-drag-ignore>
      <ItemChip chip={source} onOpen={onOpenSource} />
    </div>
  {/if}
  {#if editing}
    <NoteEditor {text} {caret} {onTextChange} onBlur={stopEditing} {onEscape} />
  {:else}
    <div
      bind:this={body}
      class="body"
      role="button"
      data-primary-field
      tabindex="0"
      aria-label="Edit note"
      data-scroll-region
      data-pan-ignore
      data-drag-ignore
      onpointerdown={onBodyPointerdown}
      onclick={onBodyClick}
      onkeydown={onBodyKeydown}
      {@attach opensField(() => {
        startEditing('end');
      })}
    >
      <NoteMarkdown source={parts.body} empty={text === ''} />
    </div>
  {/if}
</article>

<style>
  .note {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-window);
    background: var(--note-bg, var(--note-yellow));
    color: var(--note-ink);
    box-shadow: var(--shadow-note);
    transition: box-shadow var(--duration-medium) var(--ease-out);
  }

  .note.active {
    box-shadow:
      0 0 0 1.5px var(--color-border-strong),
      var(--shadow-note);
  }

  .note.dragging {
    box-shadow: var(--shadow-note-lifted);
  }

  .header {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    height: var(--window-header-height);
    padding: 0 var(--space-1) 0 var(--space-2);
    border-bottom: 1px solid var(--note-grip-hover);
    cursor: grab;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }

  .dragging .header {
    cursor: grabbing;
  }

  .handle {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: var(--note-grip);
    color: inherit;
    cursor: inherit;
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    padding: 0 var(--space-1);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .actions {
    display: inline-flex;
    flex: none;
  }

  .actions :global(.icon-button) {
    color: inherit;
    opacity: 0.6;
  }

  .actions :global(.icon-button:hover) {
    background: var(--note-grip-hover);
    opacity: 1;
  }

  .body {
    flex: 1;
    min-height: 0;
    padding: var(--space-4) 20px;
    font-size: var(--text-md);
    line-height: 1.6;
    overflow-y: auto;
    touch-action: pan-y;
    overscroll-behavior: contain;
  }

  .active .body {
    cursor: text;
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

  .note:has(:global([data-note-editor]:focus-within)) {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }
</style>
