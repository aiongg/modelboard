<script lang="ts">
  import type { Snippet } from 'svelte';
  import { modal } from '../../lib/actions/modal.ts';
  import { fitVisualViewport } from '../../lib/actions/visualViewport.ts';

  interface Props {
    open: boolean;
    onClose: () => void;
    /** Accessible name of the dialog. */
    label: string;
    /**
     * `left`: a drawer sliding in from the left edge. `confirm`: sized to a short question.
     * `wide`: room for two columns. `palette`: near the top on large screens, filling the
     * visible screen above the on-screen keyboard on small ones. `sheet`: sized to a short list,
     * rising from the bottom edge on small screens.
     */
    placement?: 'center' | 'left' | 'confirm' | 'wide' | 'palette' | 'sheet';
    children: Snippet;
  }

  let { open, onClose, label, placement = 'center', children }: Props = $props();

  /** The content stays until a frame after the dialog closed (see `modal`). */
  let shown = $state(false);
</script>

<dialog
  class="dialog {placement}"
  aria-label={label}
  {@attach modal(open, onClose, (value) => {
    shown = value;
  })}
  {@attach placement === 'palette' ? fitVisualViewport : undefined}
>
  {#if open || shown}
    <div class="body">{@render children()}</div>
  {/if}
</dialog>

<style>
  .dialog {
    max-width: none;
    max-height: none;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-ink);
  }

  .dialog::backdrop {
    background: var(--color-scrim);
  }

  .body {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--color-surface);
    box-shadow: var(--shadow-dialog);
  }

  .center .body {
    width: min(560px, calc(100vw - 32px));
    height: min(640px, calc(100dvh - 64px));
    border-radius: var(--radius-lg);
  }

  .wide .body {
    width: min(820px, calc(100vw - 32px));
    height: min(640px, calc(100dvh - 64px));
    border-radius: var(--radius-lg);
  }

  .confirm .body {
    width: min(360px, calc(100vw - 32px));
    border-radius: var(--radius-lg);
  }

  .sheet .body {
    width: min(420px, calc(100vw - 32px));
    max-height: min(640px, calc(100dvh - 64px));
    border-radius: var(--radius-lg);
  }

  /* The dialog covers the visual viewport; a press beside the body is a press on the backdrop. */
  .palette {
    inset: 0 auto auto 0;
    width: 100vw;
    height: 100dvh;
    margin: 0;
  }

  .palette .body {
    width: min(640px, calc(100vw - 32px));
    max-height: calc(100% - 2 * min(12vh, 120px));
    margin: min(12vh, 120px) auto 0;
    border-radius: var(--radius-lg);
  }

  .left {
    margin: 0;
    height: 100dvh;
  }

  .left .body {
    width: min(340px, calc(100vw - 48px));
    height: 100%;
    padding-top: var(--safe-top);
    padding-left: var(--safe-left);
    animation: slide-in var(--duration-medium) var(--ease-out);
  }

  @media (max-width: 600px) {
    .palette .body {
      width: 100%;
      height: 100%;
      max-height: none;
      margin: 0;
      padding-top: var(--safe-top);
      border-radius: 0;
    }

    .palette:not([data-keyboard]) .body {
      padding-bottom: var(--safe-bottom);
    }

    .center,
    .sheet {
      margin: auto 0 0;
    }

    .sheet .body {
      width: 100vw;
      max-height: calc(85dvh - var(--safe-top));
      padding-bottom: var(--safe-bottom);
      border-radius: var(--radius-lg) var(--radius-lg) 0 0;
    }

    .center .body {
      width: 100vw;
      height: calc(100dvh - 24px - var(--safe-top));
      padding-bottom: var(--safe-bottom);
      border-radius: var(--radius-lg) var(--radius-lg) 0 0;
    }
  }

  @keyframes slide-in {
    from {
      translate: -100% 0;
    }
  }
</style>
