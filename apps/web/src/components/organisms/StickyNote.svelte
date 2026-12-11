<script lang="ts">
  import GripHorizontal from '@lucide/svelte/icons/grip-horizontal';
  import Trash from '@lucide/svelte/icons/trash-2';
  import { NOTE_TEXT_MAX, type Point } from '@modelboard/shared';
  import type { Note } from '../../lib/core/note.ts';
  import { focusOnMount } from '../../lib/actions/focus.ts';
  import { noteDrag } from '../../lib/actions/noteDrag.ts';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';

  interface Props {
    note: Note;
    /** Current board zoom, to turn pointer movement into world movement. */
    zoom: number;
    /** Focus the text as soon as the note mounts (a freshly created note). */
    autoFocus?: boolean;
    onMove: (position: Point) => void;
    onMoveEnd: () => void;
    onTextChange: (text: string) => void;
    onTextCommit: () => void;
    onDelete: () => void;
  }

  let {
    note,
    zoom,
    autoFocus = false,
    onMove,
    onMoveEnd,
    onTextChange,
    onTextCommit,
    onDelete,
  }: Props = $props();

  let dragging = $state(false);

  const KEY_STEP = 8;
  const KEY_STEP_LARGE = 40;

  function onHandleKeydown(event: KeyboardEvent) {
    const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
    const delta: Record<string, Point> = {
      ArrowLeft: { x: -step, y: 0 },
      ArrowRight: { x: step, y: 0 },
      ArrowUp: { x: 0, y: -step },
      ArrowDown: { x: 0, y: step },
    };
    const move = delta[event.key];
    if (!move) return;
    event.preventDefault();
    onMove({ x: note.x + move.x, y: note.y + move.y });
    onMoveEnd();
  }
</script>

<article
  class="note"
  class:dragging
  style:translate="{note.x}px {note.y}px"
  style:width="{note.width}px"
  style:height="{note.height}px"
  style:--note-bg="var(--note-{note.color})"
  aria-label="Sticky note"
  data-board-item
>
  <div
    class="grip"
    data-pan-ignore
    {@attach noteDrag({
      getOrigin: () => ({ x: note.x, y: note.y }),
      getZoom: () => zoom,
      onStart: () => {
        dragging = true;
      },
      onMove: (position) => {
        onMove(position);
      },
      onEnd: (moved) => {
        dragging = false;
        if (moved) onMoveEnd();
      },
    })}
  >
    <button
      type="button"
      class="handle"
      aria-label="Move note (drag, or use the arrow keys)"
      onkeydown={onHandleKeydown}
    >
      <Icon icon={GripHorizontal} size={16} />
    </button>
    <span class="delete" data-drag-ignore>
      <IconButton icon={Trash} label="Delete note" size="sm" onclick={onDelete} />
    </span>
  </div>
  <textarea
    class="text"
    aria-label="Note text"
    placeholder="Type something…"
    maxlength={NOTE_TEXT_MAX}
    spellcheck="true"
    bind:value={() => note.text, onTextChange}
    onblur={onTextCommit}
    {@attach autoFocus && focusOnMount}></textarea>
</article>

<style>
  .note {
    position: absolute;
    left: 0;
    top: 0;
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-note);
    background: var(--note-bg, var(--note-yellow));
    color: var(--note-ink);
    box-shadow: var(--shadow-note);
    transition: box-shadow var(--duration-medium) var(--ease-out);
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
    border-radius: var(--radius-note) var(--radius-note) 0 0;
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

  .delete {
    display: inline-flex;
    opacity: 0;
    transition: opacity var(--duration-fast) var(--ease-out);
  }

  .delete :global(.icon-button) {
    width: 22px;
    height: 22px;
    color: inherit;
  }

  .delete :global(.icon-button:hover) {
    background: var(--note-grip-hover);
  }

  .note:focus-within .delete,
  .note:hover .delete {
    opacity: 0.7;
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

  .text::placeholder {
    color: currentColor;
    opacity: 0.4;
  }

  .note:has(.text:focus-visible) {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }
</style>
