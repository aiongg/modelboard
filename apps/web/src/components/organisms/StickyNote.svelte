<script lang="ts">
  import GripHorizontal from '@lucide/svelte/icons/grip-horizontal';
  import Pencil from '@lucide/svelte/icons/pencil';
  import { untrack } from 'svelte';
  import Trash from '@lucide/svelte/icons/trash-2';
  import { NOTE_TEXT_MAX, type NoteColor } from '@modelboard/shared';
  import { focusOnMount } from '../../lib/actions/focus.ts';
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
  let pressedAt = 0;
  let activatedAt = 0;

  // Records when the window became active, to tell a tap on an already-active note from the
  // tap that activated it (the window activates on pointerdown, before the click).
  $effect(() => {
    if (controls.active) activatedAt = performance.now();
  });

  function onBodyPointerdown(event: PointerEvent) {
    pressedAt = event.timeStamp;
  }

  function onBodyClick(event: MouseEvent) {
    if (event.target instanceof Element && event.target.closest('a')) return;
    const touchTap = controls.active && activatedAt < pressedAt && event.detail <= 1;
    // An empty note has nothing to read: one click starts writing.
    if (text === '' || touchTap) startEditing();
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
  <div class="grip" data-pan-ignore {@attach controls.dragHandle}>
    <button
      type="button"
      class="handle"
      aria-label="Move note (drag, or use the arrow keys)"
      onkeydown={onHandleKeydown}
    >
      <Icon icon={GripHorizontal} size={16} />
    </button>
    <span class="actions" data-drag-ignore>
      {#if !editing}
        <IconButton icon={Pencil} label="Edit note" size="sm" onclick={startEditing} />
      {/if}
      <IconButton icon={Trash} label="Delete note" size="sm" onclick={onDelete} />
    </span>
  </div>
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
    <!-- Keyboard users reach the editor through the "Edit note" button. -->
    <div
      class="body"
      role="presentation"
      data-scroll-region
      data-pan-ignore
      data-drag-ignore
      onpointerdown={onBodyPointerdown}
      onclick={onBodyClick}
      ondblclick={startEditing}
    >
      {#if text === ''}
        <p class="empty">Type something…</p>
      {:else}
        <Markdown source={text} />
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

  .grip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex: none;
    height: var(--note-grip-height);
    padding: 0 var(--space-1);
    border-radius: calc(var(--radius-window) - 1px) calc(var(--radius-window) - 1px) 0 0;
    background: var(--note-grip);
    cursor: grab;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }

  .grip:hover {
    background: var(--note-grip-hover);
  }

  .dragging .grip {
    cursor: grabbing;
  }

  .handle {
    display: inline-grid;
    place-items: center;
    height: 100%;
    padding: 0 var(--space-1);
    border: 0;
    background: transparent;
    color: inherit;
    opacity: 0.45;
    cursor: inherit;
  }

  .actions {
    display: inline-flex;
    opacity: 0;
    transition: opacity var(--duration-fast) var(--ease-out);
  }

  .actions :global(.icon-button) {
    width: 22px;
    height: 22px;
    color: inherit;
  }

  .actions :global(.icon-button:hover) {
    background: var(--note-grip-hover);
  }

  .note:focus-within .actions,
  .note:hover .actions {
    opacity: 0.7;
  }

  @media (hover: none) {
    .actions {
      opacity: 0.7;
    }
  }

  .text {
    flex: 1;
    width: 100%;
    min-height: 0;
    padding: var(--space-2) var(--space-3) var(--space-3);
    border: 0;
    background: transparent;
    color: inherit;
    font-size: 1rem;
    line-height: 1.4;
    resize: none;
    outline: none;
  }

  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: var(--space-2) var(--space-3) var(--space-3);
    font-size: 1rem;
    line-height: 1.4;
    touch-action: pan-y;
    overscroll-behavior: contain;
  }

  .body :global(.markdown) {
    line-height: 1.4;
  }

  .body :global(.markdown a) {
    color: inherit;
  }

  .body :global(.markdown code),
  .body :global(.markdown pre) {
    background: var(--note-grip);
    border-color: var(--note-grip-hover);
  }

  .body :global(.markdown blockquote) {
    color: inherit;
    border-left-color: var(--note-grip-hover);
  }

  .body :global(.markdown th),
  .body :global(.markdown td) {
    border-color: var(--note-grip-hover);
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
