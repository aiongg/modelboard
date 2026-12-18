<script lang="ts">
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import X from '@lucide/svelte/icons/x';
  import type { LightboxImage } from '../../lib/core/lightbox.ts';
  import Icon from '../atoms/Icon.svelte';
  import type { ItemChipView } from '../types.ts';
  import ImageLightbox from './ImageLightbox.svelte';
  import ItemChip from './ItemChip.svelte';

  /**
   * An item attached to a draft or a sent message: a thumbnail that opens in a lightbox when the
   * item is a picture, else the item's chip. A picture that fails to load falls back to the chip.
   */
  interface Props {
    chip: ItemChipView;
    /** The pictures of the chip's group (a message's or the draft's), which the lightbox steps through. */
    pictures?: readonly LightboxImage[] | undefined;
    /** Opens a non-image item; the chip is inert without it. */
    onOpen?: (() => void) | undefined;
    /** Takes the item out of the draft. */
    onRemove?: (() => void) | undefined;
    /** Uploads the item's file again after a failure. */
    onRetry?: (() => void) | undefined;
  }

  let { chip, pictures = [], onOpen, onRemove, onRetry }: Props = $props();

  let failedUrl = $state<string | null>(null);
  let enlarged = $state(false);

  const image = $derived(chip.image !== undefined && chip.image !== failedUrl ? chip.image : null);
  /** The group's pictures and this one's place in them; this one alone if it is not there. */
  const gallery = $derived.by(() => {
    if (image === null) return { images: [], index: 0 };
    const index = pictures.findIndex((picture) => picture.url === image);
    return index < 0
      ? { images: [{ url: image, title: chip.title }], index: 0 }
      : { images: pictures, index };
  });
  const failed = $derived(chip.upload !== undefined && chip.upload.error !== null);
  const status = $derived(
    chip.upload === undefined
      ? ''
      : chip.upload.error !== null
        ? `Not uploaded: ${chip.upload.error}`
        : `Uploading, ${String(Math.round(chip.upload.progress * 100))} %`,
  );
</script>

{#if image === null}
  <ItemChip {chip} {onOpen} {onRemove} {onRetry} />
{:else}
  <span class="thumb" class:failed title={status === '' ? chip.title : `${chip.title}. ${status}`}>
    <button
      type="button"
      class="picture"
      aria-label="Show {chip.title}"
      onclick={() => {
        enlarged = true;
      }}
    >
      <img
        src={image}
        alt={chip.title}
        loading="lazy"
        decoding="async"
        onerror={() => {
          failedUrl = image;
        }}
      />
    </button>
    {#if chip.upload !== undefined && !failed}
      <span class="visually-hidden">{status}</span>
      <span class="bar" style:--progress="{String(chip.upload.progress * 100)}%"></span>
    {/if}
    {#if failed && onRetry}
      <button type="button" class="retry" aria-label="Upload {chip.title} again" onclick={onRetry}>
        <Icon icon={RefreshCw} size={18} />
      </button>
    {/if}
    {#if onRemove}
      <button type="button" class="remove" aria-label="Remove {chip.title}" onclick={onRemove}>
        <Icon icon={X} size={12} />
      </button>
    {/if}
  </span>
  <ImageLightbox
    images={gallery.images}
    index={enlarged ? gallery.index : null}
    onClose={() => {
      enlarged = false;
    }}
  />
{/if}

<style>
  .thumb {
    position: relative;
    display: block;
    width: 72px;
    height: 72px;
    flex: none;
  }

  .picture {
    display: block;
    width: 100%;
    height: 100%;
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-hover);
    cursor: zoom-in;
  }

  .picture:hover {
    border-color: var(--color-border-strong);
  }

  .failed .picture {
    border-color: var(--color-danger);
  }

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .bar {
    position: absolute;
    right: 1px;
    bottom: 1px;
    left: 1px;
    height: 4px;
    border-radius: 0 0 var(--radius-md) var(--radius-md);
    background: linear-gradient(
      to right,
      var(--color-focus) var(--progress),
      rgb(0 0 0 / 0.35) var(--progress)
    );
    pointer-events: none;
  }

  .retry {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    border: 0;
    border-radius: var(--radius-md);
    background: rgb(0 0 0 / 0.5);
    color: white;
    cursor: pointer;
  }

  .remove {
    position: absolute;
    top: 3px;
    right: 3px;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    padding: 0;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-pill);
    background: var(--color-canvas);
    color: var(--color-ink);
    cursor: pointer;
  }

  @media (pointer: coarse) {
    /* The corner button stays small to look at; its press area reaches 44 px. */
    .remove::after {
      content: '';
      position: absolute;
      inset: -11px;
    }
  }
</style>
