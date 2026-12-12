<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { modal } from '../../lib/actions/modal.ts';

  interface Props {
    open: boolean;
    onClose: () => void;
    /** Accessible name of the sheet. */
    label: string;
    /** Shown under the handle. */
    title?: string | undefined;
    children: Snippet;
  }

  let { open, onClose, label, title, children }: Props = $props();

  /** Distance (px) a downward swipe on the handle must travel to close the sheet. */
  const SWIPE_CLOSE = 64;

  /** The content stays until a frame after the sheet closed (see `modal`). */
  let shown = $state(false);
  /** How far the sheet is pulled down, while a swipe on the handle lasts. */
  let pulled = $state<number | null>(null);

  /** Swipe down on the handle (or the title) to close; content scrolls as usual. */
  const swipe: Attachment<HTMLElement> = (node) => {
    let startY = 0;
    const onDown = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) return;
      startY = event.clientY;
      pulled = 0;
      node.setPointerCapture(event.pointerId);
    };
    const onMove = (event: PointerEvent) => {
      if (pulled === null) return;
      pulled = Math.max(0, event.clientY - startY);
    };
    const onUp = () => {
      if (pulled !== null && pulled > SWIPE_CLOSE) onClose();
      pulled = null;
    };
    const onCancel = () => {
      pulled = null;
    };
    node.addEventListener('pointerdown', onDown);
    node.addEventListener('pointermove', onMove);
    node.addEventListener('pointerup', onUp);
    node.addEventListener('pointercancel', onCancel);
    return () => {
      node.removeEventListener('pointerdown', onDown);
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerup', onUp);
      node.removeEventListener('pointercancel', onCancel);
    };
  };
</script>

<!-- A modal <dialog> sits in the top layer, above the chat and free of any ancestor's transform. -->
<dialog
  class="sheet"
  aria-label={label}
  aria-modal="true"
  {@attach modal(open, onClose, (value) => {
    shown = value;
  })}
>
  {#if open || shown}
    <div class="body" class:pulled={pulled !== null} style:translate="0 {pulled ?? 0}px">
      <div class="grab" {@attach swipe}>
        <span class="handle" aria-hidden="true"></span>
        {#if title}<h2 class="title">{title}</h2>{/if}
      </div>
      <div class="content">{@render children()}</div>
    </div>
  {/if}
</dialog>

<style>
  .sheet {
    width: min(100vw, 640px);
    max-width: none;
    max-height: none;
    margin: auto auto 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-ink);
    cursor: auto;
    user-select: text;
    -webkit-user-select: text;
  }

  .sheet::backdrop {
    background: var(--color-scrim);
  }

  /*
   * The sheet always covers the screen's bottom edge, so it takes the safe area itself even
   * where an ancestor gave it to a bar below (`--safe-bottom: 0px`).
   */
  .body {
    --touch-min: 48px;
    display: flex;
    flex-direction: column;
    max-height: calc(85dvh - env(safe-area-inset-top, 0px));
    padding: 0 env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px)
      env(safe-area-inset-left, 0px);
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
    background: var(--color-surface);
    box-shadow: var(--shadow-dialog);
    transition: translate var(--duration-medium) var(--ease-out);
    animation: slide-up var(--duration-medium) var(--ease-out);
  }

  .body.pulled {
    transition: none;
  }

  .grab {
    display: flex;
    flex-direction: column;
    align-items: center;
    flex: none;
    padding: var(--space-2) var(--space-4) var(--space-1);
    touch-action: none;
    cursor: grab;
  }

  .handle {
    width: 36px;
    height: 4px;
    border-radius: 2px;
    background: var(--color-border-strong);
  }

  .title {
    align-self: stretch;
    margin: var(--space-2) 0 0;
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }

  .content {
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 0 var(--space-2) var(--space-2);
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  @keyframes slide-up {
    from {
      translate: 0 100%;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .body {
      transition: none;
      animation: none;
    }
  }
</style>
