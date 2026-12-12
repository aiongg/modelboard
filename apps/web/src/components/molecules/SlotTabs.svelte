<script lang="ts" generics="Id extends string">
  import type { Point, Rect } from '@modelboard/shared';
  import { drag } from '../../lib/actions/drag.ts';
  import Icon from '../atoms/Icon.svelte';
  import type { SlotTab } from '../types.ts';

  interface Props {
    /** The strip's world rect: the top of its slot. */
    rect: Rect;
    /** How much larger the strip lays out its UI (CSS `zoom`), like the windows' content. */
    scale: number;
    /** Board zoom, to turn pointer movement into world movement. */
    zoom: number;
    z: number;
    tabs: readonly (SlotTab & { readonly id: Id })[];
    /** A click on a tab, or a press that may drag it: bring its window in front. */
    onPick: (id: Id) => void;
    /** A tab is dragged: the pointer in world coordinates and the movement since the press. */
    onDrag: (id: Id, world: Point, delta: Point) => void;
    /** The drag ended; `release` is false when it was called off. */
    onDragEnd: (id: Id, release: boolean) => void;
  }

  let { rect, scale, zoom, z, tabs, onPick, onDrag, onDragEnd }: Props = $props();

  let strip: HTMLElement | null = null;
  /** The tab the current press began on. */
  let pressed: Id | null = null;
  let press: Point = { x: 0, y: 0 };

  function onPressCapture(event: PointerEvent) {
    const tab = event.target instanceof Element ? event.target.closest('[data-tab]') : null;
    pressed = tabs.find((t) => t.id === tab?.getAttribute('data-tab'))?.id ?? null;
  }

  // One drag for the whole strip, so raising a tab (which re-renders the tabs) leaves it alone.
  const tabDrag = drag({
    getZoom: () => zoom,
    onStart: (pointer) => {
      const box = strip?.getBoundingClientRect();
      press = box
        ? { x: rect.x + (pointer.x - box.left) / zoom, y: rect.y + (pointer.y - box.top) / zoom }
        : { x: rect.x, y: rect.y };
      if (pressed !== null) onPick(pressed);
    },
    onMove: (delta) => {
      if (pressed !== null) onDrag(pressed, { x: press.x + delta.x, y: press.y + delta.y }, delta);
    },
    onEnd: (moved, _held, cancelled) => {
      if (moved && pressed !== null) onDragEnd(pressed, !cancelled);
      pressed = null;
    },
  });
</script>

<div
  class="strip"
  role="tablist"
  aria-label="Windows in this slot"
  data-pan-ignore
  style:translate="{rect.x}px {rect.y}px"
  style:width="{rect.width}px"
  style:height="{rect.height}px"
  style:z-index={z}
  bind:this={strip}
>
  <div class="tabs" style:zoom={scale} onpointerdowncapture={onPressCapture} {@attach tabDrag}>
    {#each tabs as tab (tab.id)}
      <button
        type="button"
        class="tab"
        class:active={tab.active}
        role="tab"
        aria-selected={tab.active}
        title={tab.title}
        data-tab={tab.id}
        onclick={() => {
          onPick(tab.id);
        }}
      >
        <Icon icon={tab.icon} size={14} />
        <span class="title">{tab.title}</span>
      </button>
    {/each}
  </div>
</div>

<style>
  .strip {
    position: absolute;
    left: 0;
    top: 0;
  }

  .tabs {
    display: flex;
    align-items: stretch;
    gap: 2px;
    height: 100%;
    overflow: hidden;
  }

  .tab {
    display: flex;
    flex: 0 1 220px;
    align-items: center;
    gap: var(--space-1);
    min-width: 48px;
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border);
    border-bottom: 0;
    border-radius: var(--radius-sm) var(--radius-sm) 0 0;
    background: var(--color-chrome);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    cursor: pointer;
    touch-action: none;
  }

  .tab.active {
    background: var(--color-surface);
    color: var(--color-ink);
    font-weight: var(--weight-medium);
  }

  .tab:hover {
    color: var(--color-ink);
  }

  .tab:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: -2px;
  }

  .tab > :global(svg) {
    flex: none;
  }

  .title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
