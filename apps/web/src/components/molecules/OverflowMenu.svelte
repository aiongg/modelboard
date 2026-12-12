<script lang="ts">
  import EllipsisVertical from '@lucide/svelte/icons/ellipsis-vertical';
  import type { Snippet } from 'svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Popover from '../atoms/Popover.svelte';

  interface Props {
    /** Accessible name of the button and the panel. */
    label?: string;
    width?: string;
    /** The panel opened, e.g. to refresh what it shows. */
    onOpen?: (() => void) | undefined;
    /** The panel's content; `close` shuts it after a pick. */
    children: Snippet<[close: () => void]>;
  }

  let { label = 'More', width = '300px', onOpen, children }: Props = $props();

  let open = $state(false);
  let anchor = $state<HTMLElement>();

  function close() {
    open = false;
  }
</script>

<span class="overflow" bind:this={anchor} data-drag-ignore data-pan-ignore>
  <IconButton
    icon={EllipsisVertical}
    {label}
    size="sm"
    active={open}
    aria-haspopup="dialog"
    aria-expanded={open}
    onclick={() => {
      open = !open;
      if (open) onOpen?.();
    }}
  />
  <Popover {open} {anchor} align="end" {width} {label} onClose={close}>
    <div class="body">
      {@render children(close)}
    </div>
  </Popover>
</span>

<style>
  .overflow {
    position: relative;
    display: inline-flex;
    flex: none;
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-2);
    overflow-y: auto;
  }
</style>
