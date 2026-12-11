<script lang="ts">
  import Minus from '@lucide/svelte/icons/minus';
  import Plus from '@lucide/svelte/icons/plus';
  import Button from '../atoms/Button.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Panel from '../atoms/Panel.svelte';

  interface Props {
    zoom: number;
    minZoom: number;
    maxZoom: number;
    onZoomIn: () => void;
    onZoomOut: () => void;
    onReset: () => void;
  }

  let { zoom, minZoom, maxZoom, onZoomIn, onZoomOut, onReset }: Props = $props();
  const percent = $derived(Math.round(zoom * 100));
</script>

<Panel role="group" aria-label="Zoom">
  <IconButton
    icon={Minus}
    label="Zoom out"
    size="sm"
    aria-keyshortcuts="-"
    disabled={zoom <= minZoom}
    onclick={onZoomOut}
  />
  <Button aria-label="Zoom {percent}%, reset to 100%" aria-keyshortcuts="0" onclick={onReset}>
    <span class="percent">{percent}%</span>
  </Button>
  <IconButton
    icon={Plus}
    label="Zoom in"
    size="sm"
    aria-keyshortcuts="+"
    disabled={zoom >= maxZoom}
    onclick={onZoomIn}
  />
</Panel>

<style>
  .percent {
    display: inline-block;
    min-width: 3.5ch;
    text-align: center;
  }
</style>
