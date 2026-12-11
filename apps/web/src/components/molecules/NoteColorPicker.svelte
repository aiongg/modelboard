<script lang="ts">
  import Palette from '@lucide/svelte/icons/palette';
  import { NOTE_COLORS, type NoteColor } from '@modelboard/shared';
  import IconButton from '../atoms/IconButton.svelte';
  import Popover from '../atoms/Popover.svelte';

  interface Props {
    color: NoteColor;
    onPick: (color: NoteColor) => void;
  }

  let { color, onPick }: Props = $props();

  let open = $state(false);
  let toggle = $state<HTMLElement>();

  function pick(next: NoteColor) {
    open = false;
    onPick(next);
  }
</script>

<span class="picker">
  <span class="toggle" bind:this={toggle}>
    <IconButton
      icon={Palette}
      label="Note colour"
      size="sm"
      aria-expanded={open}
      onclick={() => {
        open = !open;
      }}
    />
  </span>
  <Popover
    {open}
    onClose={() => {
      open = false;
    }}
    label="Note colour"
    anchor={toggle}
    align="end"
    width="max-content"
  >
    <div class="swatches">
      {#each NOTE_COLORS as option (option)}
        <button
          type="button"
          class="swatch"
          style:background="var(--note-{option})"
          aria-label={option}
          aria-pressed={option === color}
          onclick={() => {
            pick(option);
          }}
        ></button>
      {/each}
    </div>
  </Popover>
</span>

<style>
  .picker {
    position: relative;
    display: inline-flex;
  }

  .toggle {
    display: inline-flex;
  }

  .swatches {
    display: flex;
    justify-content: center;
    gap: var(--space-2);
    padding: var(--space-2);
  }

  .swatch {
    width: 28px;
    height: 28px;
    min-width: var(--touch-min, 0px);
    min-height: var(--touch-min, 0px);
    padding: 0;
    border: 1px solid var(--color-border-strong);
    border-radius: 50%;
    cursor: pointer;
  }

  .swatch[aria-pressed='true'] {
    outline: 2px solid var(--color-accent);
    outline-offset: 1px;
  }
</style>
