<script lang="ts">
  import Bot from '@lucide/svelte/icons/bot';
  import StickyNote from '@lucide/svelte/icons/sticky-note';
  import type { Rect } from '@modelboard/shared';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';

  interface Props {
    /** The empty slot, in world coordinates. */
    rect: Rect;
    /** How much larger it lays out its UI (CSS `zoom`), like the windows' content. */
    scale: number;
    z: number;
    onNewChat: () => void;
    onNewNote: () => void;
  }

  let { rect, scale, z, onNewChat, onNewNote }: Props = $props();
</script>

<div
  class="slot"
  style:translate="{rect.x}px {rect.y}px"
  style:width="{rect.width}px"
  style:height="{rect.height}px"
  style:z-index={z}
>
  <div class="actions" style:zoom={scale} data-pan-ignore>
    <Button variant="outline" onclick={onNewChat}>
      <Icon icon={Bot} size={16} />
      New chat
    </Button>
    <Button variant="outline" onclick={onNewNote}>
      <Icon icon={StickyNote} size={16} />
      New note
    </Button>
  </div>
</div>

<style>
  /* Presses on the empty slot reach the board; only the buttons take them. */
  .slot {
    position: absolute;
    left: 0;
    top: 0;
    display: grid;
    place-items: center;
    border: 2px dashed var(--color-border);
    border-radius: var(--radius-window);
    pointer-events: none;
  }

  .actions {
    display: flex;
    gap: var(--space-2);
    pointer-events: auto;
  }
</style>
