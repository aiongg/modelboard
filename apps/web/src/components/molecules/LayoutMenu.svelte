<script lang="ts">
  import LayoutDashboard from '@lucide/svelte/icons/layout-dashboard';
  import type { ScreenPreset } from '@modelboard/shared';
  import { PRESET_LABELS, presetIcon, SCREEN_PRESETS } from '../../lib/core/slotLayout.ts';
  import IconButton from '../atoms/IconButton.svelte';
  import Popover from '../atoms/Popover.svelte';

  interface Props {
    /** Lays the current cell's windows out in `preset`. */
    onPick: (preset: ScreenPreset) => void;
  }

  let { onPick }: Props = $props();

  let open = $state(false);
  let anchor = $state<HTMLElement>();

  /** Icon size in CSS pixels; a cell is 1920 × 1200. */
  const W = 32;
  const H = 20;
</script>

<span class="anchor" bind:this={anchor}>
  <IconButton
    icon={LayoutDashboard}
    size="sm"
    label="Screen layout"
    aria-haspopup="true"
    aria-expanded={open}
    onclick={() => {
      open = !open;
    }}
  />
  <Popover
    {open}
    {anchor}
    align="end"
    width="240px"
    label="Screen layout"
    onClose={() => {
      open = false;
    }}
  >
    <div class="presets" role="group" aria-label="Lay out this screen's windows">
      {#each SCREEN_PRESETS as preset (preset)}
        <button
          type="button"
          class="preset"
          onclick={() => {
            open = false;
            onPick(preset);
          }}
        >
          <svg width={W} height={H} viewBox="0 0 {W} {H}" aria-hidden="true">
            {#each presetIcon(preset) as r, i (i)}
              <rect
                x={r.x * W + 0.5}
                y={r.y * H + 0.5}
                width={Math.max(1, r.width * W - 1)}
                height={Math.max(1, r.height * H - 1)}
                rx="1.5"
              />
            {/each}
          </svg>
          <span>{PRESET_LABELS[preset]}</span>
        </button>
      {/each}
    </div>
  </Popover>
</span>

<style>
  .anchor {
    position: relative;
    display: inline-flex;
  }

  .presets {
    display: flex;
    flex-direction: column;
    padding: var(--space-1);
  }

  .preset {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--control-size-sm);
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .preset:hover,
  .preset:focus-visible {
    background: var(--color-surface-hover);
  }

  rect {
    fill: var(--color-accent-soft);
    stroke: var(--color-accent);
    stroke-width: 1;
  }
</style>
