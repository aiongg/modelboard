<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import Icon from '../atoms/Icon.svelte';
  import type { AttachmentChipView } from '../types.ts';

  interface Props {
    chip: AttachmentChipView;
    /** Focuses the item's window; the chip is inert without it or when the item is gone. */
    onOpen?: (() => void) | undefined;
    /** Takes the item out of the draft. */
    onRemove?: (() => void) | undefined;
  }

  let { chip, onOpen, onRemove }: Props = $props();

  const open = $derived(chip.onBoard ? onOpen : undefined);
</script>

<span class="attachment" class:gone={!chip.onBoard} title={chip.title}>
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
  {#if onRemove}
    <button type="button" class="remove" aria-label="Remove {chip.title}" onclick={onRemove}>
      <Icon icon={X} size={12} />
    </button>
  {/if}
</span>

<style>
  .attachment {
    display: inline-flex;
    align-items: center;
    min-width: 0;
    max-width: 100%;
    height: 24px;
    border-radius: var(--radius-pill);
    background: var(--color-surface-hover);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .gone {
    opacity: 0.6;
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
    cursor: pointer;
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
    .attachment {
      height: 32px;
    }

    .remove {
      width: 28px;
      height: 28px;
    }
  }
</style>
