<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import { modal } from '../../lib/actions/modal.ts';
  import Icon from '../atoms/Icon.svelte';

  /** A picture over the whole screen; a press anywhere, or Escape, closes it. */
  interface Props {
    /** Null: closed. */
    image: { readonly url: string; readonly title: string } | null;
    onClose: () => void;
  }

  let { image, onClose }: Props = $props();

  /** The picture stays until a frame after the dialog closed (see `modal`). */
  let shown = $state<{ readonly url: string; readonly title: string } | null>(null);
  const current = $derived(image ?? shown);
</script>

<dialog
  class="lightbox"
  aria-label={current === null || current.title === '' ? 'Image' : current.title}
  {@attach modal(image !== null, onClose, (value) => {
    shown = value ? image : null;
  })}
>
  {#if current}
    <button type="button" class="surface" aria-label="Close" onclick={onClose}>
      <img src={current.url} alt={current.title} />
      {#if current.title !== ''}<span class="caption">{current.title}</span>{/if}
    </button>
    <span class="close" aria-hidden="true"><Icon icon={X} size={20} /></span>
  {/if}
</dialog>

<style>
  .lightbox {
    inset: 0;
    width: 100vw;
    max-width: none;
    height: 100dvh;
    max-height: none;
    margin: 0;
    padding: 0;
    border: 0;
    background: rgb(0 0 0 / 0.88);
  }

  .lightbox::backdrop {
    background: transparent;
  }

  .surface {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    width: 100%;
    height: 100%;
    padding: calc(var(--safe-top) + var(--space-6)) var(--space-3)
      calc(var(--safe-bottom) + var(--space-3));
    border: 0;
    background: none;
    cursor: zoom-out;
  }

  img {
    min-height: 0;
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    border-radius: var(--radius-sm);
  }

  .caption {
    max-width: 100%;
    color: rgb(255 255 255 / 0.85);
    font-size: var(--text-sm);
    overflow-wrap: anywhere;
  }

  .close {
    position: absolute;
    top: calc(var(--safe-top) + var(--space-2));
    right: var(--space-2);
    display: grid;
    place-items: center;
    width: 48px;
    height: 48px;
    color: white;
    pointer-events: none;
  }
</style>
