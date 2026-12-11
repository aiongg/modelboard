<script lang="ts">
  import StickyNoteIcon from '@lucide/svelte/icons/sticky-note';
  import { untrack } from 'svelte';
  import Trash from '@lucide/svelte/icons/trash-2';
  import { NOTE_TEXT_MAX, type NoteColor } from '@modelboard/shared';
  import { focusOnMount } from '../../lib/actions/focus.ts';
  import { splitNoteTitle } from '../../lib/core/noteTitle.ts';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Markdown from '../atoms/Markdown.svelte';
  import type { WindowControls } from '../types.ts';

  interface Props {
    text: string;
    color: NoteColor;
    /** Title of the agent the note came from; null when there is none or it is gone. */
    sourceTitle?: string | null;
    onSourceClick?: () => void;
    /** From the `BoardWindow` around the note. */
    controls: WindowControls;
    /** Focus the text as soon as the note mounts (a freshly created note). */
    autoFocus?: boolean;
    onTextChange: (text: string) => void;
    onTextCommit: () => void;
    onDelete: () => void;
  }

  let {
    text,
    color,
    sourceTitle = null,
    onSourceClick,
    controls,
    autoFocus = false,
    onTextChange,
    onTextCommit,
    onDelete,
  }: Props = $props();

  // A note opens in the editor when it is created; otherwise it shows the rendered text.
  let editing = $state(untrack(() => autoFocus));
  const parts = $derived(splitNoteTitle(text));
  let pressedAt = 0;
  let activatedAt = 0;
  let pointerType = 'mouse';

  // Records when the window became active, to tell a tap on an already-active note from the
  // tap that activated it (the window activates on pointerdown, before the click).
  $effect(() => {
    if (controls.active) activatedAt = performance.now();
  });

  function onBodyPointerdown(event: PointerEvent) {
    pressedAt = event.timeStamp;
    pointerType = event.pointerType;
  }

  function onBodyClick(event: MouseEvent) {
    if (event.target instanceof Element && event.target.closest('a')) return;
    // Selecting text to copy it is not a request to edit.
    if (window.getSelection()?.isCollapsed === false) return;
    // A first tap on a touch screen only activates the window.
    const firstTap = pointerType !== 'mouse' && !(controls.active && activatedAt < pressedAt);
    // An empty note has nothing to read: one tap starts writing.
    if (text === '' || !firstTap) startEditing();
  }

  function onBodyKeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.target !== event.currentTarget) return;
    event.preventDefault();
    startEditing();
  }

  function startEditing() {
    editing = true;
  }

  function stopEditing() {
    editing = false;
    onTextCommit();
  }

  function onTextKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    stopEditing();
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
      <IconButton icon={Trash} label="Delete note" size="sm" onclick={onDelete} />
    </span>
  </header>
  {#if sourceTitle !== null}
    <button type="button" class="source" data-drag-ignore onclick={onSourceClick}>
      from {sourceTitle}
    </button>
  {/if}
  {#if editing}
    <textarea
      class="text"
      aria-label="Note text"
      placeholder="Type something…"
      maxlength={NOTE_TEXT_MAX}
      spellcheck="true"
      bind:value={() => text, onTextChange}
      onblur={stopEditing}
      onkeydown={onTextKeydown}
      {@attach focusOnMount}></textarea>
  {:else}
    <div
      class="body"
      role="button"
      tabindex="0"
      aria-label="Edit note"
      data-scroll-region
      data-pan-ignore
      data-drag-ignore
      onpointerdown={onBodyPointerdown}
      onclick={onBodyClick}
      onkeydown={onBodyKeydown}
    >
      {#if text === ''}
        <p class="empty">Type something…</p>
      {:else}
        <Markdown source={parts.body} />
      {/if}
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

  .text,
  .body {
    flex: 1;
    min-height: 0;
    padding: var(--space-4) 20px;
    font-size: 0.9375rem;
    line-height: 1.6;
  }

  .text {
    width: 100%;
    border: 0;
    background: transparent;
    color: inherit;
    resize: none;
    outline: none;
  }

  .body {
    overflow-y: auto;
    cursor: text;
    touch-action: pan-y;
    overscroll-behavior: contain;
  }

  /* Spacing and headings as GitHub renders Markdown. */
  .body :global(.markdown) {
    line-height: 1.6;
  }

  .body :global(.markdown :is(p, ul, ol, pre, blockquote, table, hr)) {
    margin: 0 0 1em;
  }

  .body :global(.markdown :is(ul, ol) :is(ul, ol)) {
    margin: 0.25em 0 0;
  }

  .body :global(.markdown ul) {
    list-style-type: disc;
  }

  .body :global(.markdown ul ul) {
    list-style-type: circle;
  }

  .body :global(.markdown :is(ul, ol)) {
    padding-left: 2em;
  }

  .body :global(.markdown li + li) {
    margin-top: 0.25em;
  }

  .body :global(.markdown li > p) {
    margin: 1em 0 0.5em;
  }

  .body :global(.markdown li:has(> input[type='checkbox'])) {
    list-style: none;
  }

  .body :global(.markdown li > input[type='checkbox']) {
    margin: 0 0.4em 0 -1.5em;
  }

  .body :global(.markdown :is(h1, h2, h3, h4, h5, h6)) {
    margin: 1.5em 0 0.75em;
    font-weight: 600;
    line-height: 1.25;
  }

  .body :global(.markdown h1) {
    font-size: 1.6em;
  }

  .body :global(.markdown h2) {
    font-size: 1.35em;
  }

  .body :global(.markdown :is(h1, h2)) {
    padding-bottom: 0.3em;
    border-bottom: 1px solid var(--note-grip-hover);
  }

  .body :global(.markdown h3) {
    font-size: 1.15em;
  }

  .body :global(.markdown :is(h4, h5, h6)) {
    font-size: 1em;
  }

  .body :global(.markdown > :first-child) {
    margin-top: 0;
  }

  .body :global(.markdown > :last-child) {
    margin-bottom: 0;
  }

  .body :global(.markdown a) {
    color: var(--color-accent);
  }

  .body :global(.markdown code),
  .body :global(.markdown pre) {
    background: var(--note-grip);
  }

  .body :global(.markdown pre) {
    padding: var(--space-3) var(--space-4);
    border: 0;
  }

  .body :global(.markdown pre code) {
    background: none;
  }

  .body :global(.markdown blockquote) {
    padding-left: 1em;
    border-left: 0.25em solid var(--note-grip-hover);
    color: inherit;
    opacity: 0.75;
  }

  .body :global(.markdown :is(th, td)) {
    padding: 6px 13px;
    border-color: var(--note-grip-hover);
  }

  .body :global(.markdown hr) {
    border-top: 2px solid var(--note-grip-hover);
  }

  .empty {
    margin: 0;
    opacity: 0.4;
  }

  .source {
    flex: none;
    max-width: 100%;
    padding: 2px var(--space-3) 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--text-xs);
    opacity: 0.6;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
    overflow: hidden;
    cursor: pointer;
  }

  .source:hover {
    opacity: 0.9;
    text-decoration: underline;
  }

  .text::placeholder {
    color: currentColor;
    opacity: 0.4;
  }

  .note:has(.text:focus-visible) {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }
</style>
