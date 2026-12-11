<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import type { Attachment } from 'svelte/attachments';
  import { drag } from '../../lib/actions/drag.ts';
  import { dropIndex, type TabSlot } from '../../lib/core/tabs.ts';
  import IconButton from '../atoms/IconButton.svelte';
  import WorkspaceTab from '../molecules/WorkspaceTab.svelte';
  import type { WorkspaceView } from '../types.ts';

  interface Props {
    tabs: readonly WorkspaceView[];
    activeId: string | null;
    /** Narrow tabs for small screens. */
    compact: boolean;
    onSelect: (id: string) => void;
    onClose: (id: string) => void;
    onOpenFolder: () => void;
    /** A tab was dragged to position `index`. */
    onMove: (id: string, index: number) => void;
  }

  let { tabs, activeId, compact, onSelect, onClose, onOpenFolder, onMove }: Props = $props();

  /** How long a finger rests on a tab before it drags rather than scrolls the row. */
  const HOLD_MS = 350;
  /** Distance from the row's ends, in pixels, at which a drag scrolls it, and the step. */
  const EDGE = 32;
  const SCROLL_STEP = 8;

  interface Sort {
    readonly id: string;
    readonly from: number;
    readonly slots: readonly TabSlot[];
    /** Width the dragged tab frees or takes, gap included. */
    readonly span: number;
    readonly startScroll: number;
    readonly startX: number;
    pointerX: number;
    dx: number;
    to: number;
    frame: number;
  }

  let sort = $state<Sort | null>(null);

  let scroller = $state<HTMLElement>();

  function start(id: string, pointerX: number) {
    if (!scroller) return;
    const slots = [...scroller.children].map((tab) => tab.getBoundingClientRect());
    const from = tabs.findIndex((tab) => tab.id === id);
    const slot = slots[from];
    if (!slot) return;
    const gap = parseFloat(getComputedStyle(scroller).columnGap) || 0;
    sort = {
      id,
      from,
      slots,
      span: slot.width + gap,
      startScroll: scroller.scrollLeft,
      startX: pointerX,
      pointerX,
      dx: 0,
      to: from,
      frame: requestAnimationFrame(scrollAtEdges),
    };
  }

  function follow() {
    if (!sort || !scroller) return;
    const { slots, from } = sort;
    const moved = sort.pointerX - sort.startX + scroller.scrollLeft - sort.startScroll;
    const [first, slot, last] = [slots[0], slots[from], slots.at(-1)];
    if (!first || !slot || !last) return;
    sort.dx = Math.min(Math.max(moved, first.left - slot.left), last.right - slot.right);
    sort.to = dropIndex(slots, from, sort.dx);
  }

  function scrollAtEdges() {
    if (!sort || !scroller) return;
    // A press that hasn't moved scrolls nothing, wherever it rests.
    if (sort.pointerX !== sort.startX) {
      const { left, right } = scroller.getBoundingClientRect();
      if (sort.pointerX < left + EDGE) scroller.scrollLeft -= SCROLL_STEP;
      else if (sort.pointerX > right - EDGE) scroller.scrollLeft += SCROLL_STEP;
      follow();
    }
    sort.frame = requestAnimationFrame(scrollAtEdges);
  }

  function end(commit: boolean) {
    if (!sort) return;
    const { id, from, to, frame } = sort;
    cancelAnimationFrame(frame);
    sort = null;
    if (commit && to !== from) onMove(id, to);
  }

  const handle = (id: string): Attachment<HTMLElement> => {
    let startX = 0;
    return drag({
      getZoom: () => 1,
      holdMs: (pointerType) => (pointerType === 'touch' ? HOLD_MS : 0),
      onStart: (pointer) => {
        startX = pointer.x;
      },
      onHold: () => {
        start(id, startX);
      },
      onMove: (_delta, pointer) => {
        if (!sort) start(id, startX);
        if (!sort) return;
        sort.pointerX = pointer.x;
        follow();
      },
      onEnd: (moved, _held, cancelled) => {
        end(moved && !cancelled);
      },
    });
  };

  /** Once a long press drags a tab, the finger no longer scrolls the row. */
  const holdStill: Attachment<HTMLElement> = (node) => {
    const onTouchMove = (event: TouchEvent) => {
      if (sort) event.preventDefault();
    };
    node.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      node.removeEventListener('touchmove', onTouchMove);
    };
  };

  /** How far each tab is drawn from its place while one is dragged. */
  function shift(index: number): number {
    if (!sort) return 0;
    const { from, to, dx, span } = sort;
    if (index === from) return dx;
    if (index > from && index <= to) return -span;
    if (index < from && index >= to) return span;
    return 0;
  }

  $effect(() => {
    if (!activeId || !scroller) return;
    scroller
      .querySelector('[data-active]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  });
</script>

<div class="tabs" class:compact>
  <div
    class="scroller"
    role="tablist"
    aria-label="Open workspaces"
    bind:this={scroller}
    {@attach holdStill}
  >
    {#each tabs as tab, index (tab.id)}
      <WorkspaceTab
        label={tab.label}
        path={tab.path}
        machine={tab.machine}
        offline={tab.offline}
        href={tab.href}
        active={tab.id === activeId}
        onSelect={() => {
          onSelect(tab.id);
        }}
        onClose={() => {
          onClose(tab.id);
        }}
        handle={handle(tab.id)}
        dragging={sort?.id === tab.id}
        sorting={sort !== null}
        shift={shift(index)}
      />
    {/each}
  </div>
  <span class="add">
    <IconButton icon={Plus} label="Open folder" size="sm" onclick={onOpenFolder} />
  </span>
</div>

<style>
  .tabs {
    display: flex;
    align-items: flex-end;
    flex: 0 1 auto;
    min-width: 0;
    height: 100%;
  }

  /* Tabs shrink to their minimum before the row starts to scroll. */
  .compact {
    --tab-min-width: 84px;
    --tab-max-width: 150px;
  }

  /* Scrolls sideways when the tabs don't fit; the + after it stays in view. */
  .scroller {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    min-width: 0;
    height: 100%;
    overflow-x: auto;
    overflow-y: hidden;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
  }

  .scroller::-webkit-scrollbar {
    display: none;
  }

  .add {
    display: inline-flex;
    align-self: center;
    flex: none;
    margin-left: var(--space-1);
  }
</style>
