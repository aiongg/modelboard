<script lang="ts">
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import X from '@lucide/svelte/icons/x';
  import Icon from '../atoms/Icon.svelte';
  import type { ItemChipView } from '../types.ts';

  interface Props {
    chip: ItemChipView;
    /** Opens the item; the chip is inert without it or when the item is gone. */
    onOpen?: (() => void) | undefined;
    /** Takes the item out of the draft. */
    onRemove?: (() => void) | undefined;
    /** Uploads the item's file again after a failure. */
    onRetry?: (() => void) | undefined;
  }

  let { chip, onOpen, onRemove, onRetry }: Props = $props();

  const open = $derived(chip.onBoard ? onOpen : undefined);
  const failed = $derived(chip.upload !== undefined && chip.upload.error !== null);
  const status = $derived(
    chip.upload === undefined
      ? ''
      : chip.upload.error !== null
        ? `Not uploaded: ${chip.upload.error}`
        : `Uploading, ${String(Math.round(chip.upload.progress * 100))} %`,
  );
</script>

<!--
  Surroundings may set --item-chip-bg and --item-chip-ink, e.g. a note's own colours, and
  --item-chip-target, the height an open chip takes presses over.
-->
<span
  class="chip"
  class:gone={!chip.onBoard}
  class:uploading={chip.upload !== undefined && !failed}
  class:failed
  style:--progress={chip.upload ? `${String(chip.upload.progress * 100)}%` : undefined}
  title={status === '' ? chip.title : `${chip.title}. ${status}`}
>
  {#if status !== ''}
    <span class="visually-hidden">{status}</span>
  {/if}
  {#if open}
    <button type="button" class="label" onclick={open}>
      <Icon icon={chip.icon} size={14} />
      <span class="title">{chip.title}</span>
    </button>
  {:else}
    <span class="label">
      <Icon icon={chip.icon} size={14} />
      <span class="title">{chip.title}</span>
    </span>
  {/if}
  {#if failed && onRetry}
    <button type="button" class="remove" aria-label="Upload {chip.title} again" onclick={onRetry}>
      <Icon icon={RefreshCw} size={12} />
    </button>
  {/if}
  {#if onRemove}
    <button type="button" class="remove" aria-label="Remove {chip.title}" onclick={onRemove}>
      <Icon icon={X} size={12} />
    </button>
  {/if}
</span>

<style>
  .chip {
    display: inline-flex;
    align-items: center;
    min-width: 0;
    max-width: 100%;
    height: 24px;
    border-radius: var(--radius-pill);
    background: var(--item-chip-bg, var(--color-surface-hover));
    color: var(--item-chip-ink, var(--color-ink-muted));
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .gone {
    opacity: 0.6;
  }

  .uploading {
    background: linear-gradient(
      to right,
      var(--color-surface-active) var(--progress),
      var(--color-surface-hover) var(--progress)
    );
  }

  .failed {
    outline: 1px solid var(--color-danger);
    outline-offset: -1px;
  }

  .label {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    height: 100%;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: inherit;
    background: none;
    color: inherit;
    font: inherit;
  }

  button.label {
    position: relative;
    cursor: pointer;
  }

  button.label::after {
    position: absolute;
    inset: min(0px, calc((100% - var(--item-chip-target, 0px)) / 2)) 0;
    content: '';
  }

  button.label:hover {
    color: var(--color-ink);
  }

  .title {
    max-width: 16em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .remove {
    display: inline-grid;
    place-items: center;
    width: 20px;
    height: 20px;
    margin-right: 2px;
    margin-left: calc(-1 * var(--space-1));
    padding: 0;
    border: 0;
    border-radius: var(--radius-pill);
    background: none;
    color: inherit;
    cursor: pointer;
  }

  .remove:hover {
    background: var(--color-surface-active);
    color: var(--color-ink);
  }

  @media (pointer: coarse) {
    .chip {
      height: 32px;
    }

    .remove {
      width: 28px;
      height: 28px;
    }
  }
</style>
