<script lang="ts">
  import Maximize2 from '@lucide/svelte/icons/maximize-2';
  import Minimize2 from '@lucide/svelte/icons/minimize-2';
  import IconButton from '../atoms/IconButton.svelte';
  import type { WindowMaximize } from '../types.ts';

  interface Props {
    /** Null shows nothing. */
    maximize: WindowMaximize | null;
  }

  let { maximize }: Props = $props();
</script>

{#if maximize}
  <span class="maximize" data-drag-ignore>
    <IconButton
      icon={maximize.on ? Minimize2 : Maximize2}
      label={maximize.on ? 'Restore window' : 'Maximize window'}
      size="sm"
      aria-pressed={maximize.on}
      onclick={maximize.toggle}
    />
  </span>
{/if}

<style>
  .maximize {
    display: inline-flex;
  }
</style>
