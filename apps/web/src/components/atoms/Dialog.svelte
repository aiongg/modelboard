<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';

  interface Props {
    open: boolean;
    onClose: () => void;
    /** Accessible name of the dialog. */
    label: string;
    /** `left`: a drawer sliding in from the left edge. `confirm`: sized to a short question.
     *  `wide`: room for two columns. */
    placement?: 'center' | 'left' | 'confirm' | 'wide';
    children: Snippet;
  }

  let { open, onClose, label, placement = 'center', children }: Props = $props();

  /** Modal while open: focus stays inside, Escape and a backdrop press close it. */
  const modal: Attachment<HTMLDialogElement> = (dialog) => {
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
    const onCancel = (event: Event) => {
      event.preventDefault();
      onClose();
    };
    // The dialog has no padding, so a press on the dialog element itself is on the backdrop.
    const onPointerDown = (event: PointerEvent) => {
      if (event.target === dialog) onClose();
    };
    dialog.addEventListener('cancel', onCancel);
    dialog.addEventListener('pointerdown', onPointerDown);
    return () => {
      dialog.removeEventListener('cancel', onCancel);
      dialog.removeEventListener('pointerdown', onPointerDown);
    };
  };
</script>

<dialog class="dialog {placement}" aria-label={label} {@attach modal}>
  {#if open}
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
    .center {
      margin: auto 0 0;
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
