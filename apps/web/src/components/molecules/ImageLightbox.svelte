<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import type { Attachment } from 'svelte/attachments';
  import { modal } from '../../lib/actions/modal.ts';
  import {
    clampView,
    FIT,
    onPicture,
    panBy,
    toggleZoom,
    zoomAt,
    zoomFrame,
    type Point,
    type Size,
    type ZoomView,
  } from '../../lib/core/zoomPan.ts';
  import Icon from '../atoms/Icon.svelte';

  /**
   * A picture over the whole screen that zooms (pinch, wheel, double tap) and pans (drag). The X
   * button, Escape, or a tap beside the picture while it fits closes it.
   */
  interface Props {
    /** Null: closed. */
    image: { readonly url: string; readonly title: string } | null;
    onClose: () => void;
  }

  let { image, onClose }: Props = $props();

  /** The picture stays until a frame after the dialog closed (see `modal`). */
  let shown = $state<{ readonly url: string; readonly title: string } | null>(null);
  const current = $derived(image ?? shown);

  /** A finger moving less than this is still a tap. */
  const TAP_SLOP_PX = 10;
  /** Two taps within this time and distance are a double tap. */
  const DOUBLE_TAP_MS = 300;
  const DOUBLE_TAP_PX = 30;

  let natural = $state<{ readonly url: string; readonly size: Size } | null>(null);
  let stage = $state<Size>({ width: 0, height: 0 });
  let box = $state<Point & Size>({ x: 0, y: 0, width: 0, height: 0 });
  /** The view of the picture at `url`; any other picture, and each opening, starts at fit. */
  let view = $state<{ readonly url: string; readonly view: ZoomView } | null>(null);
  /** A double tap's zoom eases in; gestures follow the fingers. */
  let easing = $state(false);
  let dragging = $state(false);

  const frame = $derived(
    current && natural?.url === current.url ? zoomFrame(natural.size, stage, box) : null,
  );
  const shownView = $derived(
    frame && view && view.url === current?.url ? clampView(view.view, frame) : FIT,
  );

  /** On the fit box: keeps its and the stage's (its parent's) sizes current. */
  const measure: Attachment<HTMLElement> = (node) => {
    const parent = node.parentElement;
    if (!parent) return;
    const update = () => {
      const s = parent.getBoundingClientRect();
      const b = node.getBoundingClientRect();
      stage = { width: s.width, height: s.height };
      box = { x: b.left - s.left, y: b.top - s.top, width: b.width, height: b.height };
    };
    const observer = new ResizeObserver(update);
    observer.observe(parent);
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  };

  /** Pointer and wheel gestures on the stage; the browser's own zoom and scroll stay out. */
  const gestures: Attachment<HTMLElement> = (node) => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- gesture bookkeeping, not state
    const pointers = new Map<number, Point>();
    /** The press that may become a tap; null once it moved, or a second finger came. */
    let press: Point | null = null;
    let lastTap: { at: Point; time: number } | null = null;

    const pointAt = (event: { clientX: number; clientY: number }): Point => {
      const r = node.getBoundingClientRect();
      return { x: event.clientX - r.left, y: event.clientY - r.top };
    };
    const set = (next: ZoomView, ease = false) => {
      if (!current) return;
      easing = ease;
      view = { url: current.url, view: next };
    };

    const onDown = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      node.setPointerCapture(event.pointerId);
      const at = pointAt(event);
      pointers.set(event.pointerId, at);
      press = pointers.size === 1 ? at : null;
      dragging = true;
    };

    const onMove = (event: PointerEvent) => {
      const before = pointers.get(event.pointerId);
      if (!before || !frame) return;
      const at = pointAt(event);
      const [a, b] = [...pointers.values()];
      pointers.set(event.pointerId, at);
      if (press && Math.hypot(at.x - press.x, at.y - press.y) > TAP_SLOP_PX) press = null;
      if (a && b) {
        // Two fingers: zoom by the change in their distance about their midpoint, and pan by
        // the midpoint's move.
        const other = a === before ? b : a;
        const d0 = Math.hypot(before.x - other.x, before.y - other.y);
        if (d0 < 1) return;
        const d1 = Math.hypot(at.x - other.x, at.y - other.y);
        const mid0 = { x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 };
        const mid1 = { x: (at.x + other.x) / 2, y: (at.y + other.y) / 2 };
        const zoomed = zoomAt(shownView, frame, mid0, shownView.scale * (d1 / d0));
        set(panBy(zoomed, frame, mid1.x - mid0.x, mid1.y - mid0.y));
      } else if (!press && shownView.scale > 1) {
        set(panBy(shownView, frame, at.x - before.x, at.y - before.y));
      }
    };

    const onUp = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId) || pointers.size > 0) return;
      dragging = false;
      const tap = press;
      press = null;
      if (!tap || event.type === 'pointercancel' || !frame) return;
      if (shownView.scale <= 1 && !onPicture(shownView, frame, tap)) {
        lastTap = null;
        onClose();
        return;
      }
      const prev = lastTap;
      if (
        prev &&
        event.timeStamp - prev.time < DOUBLE_TAP_MS &&
        Math.hypot(tap.x - prev.at.x, tap.y - prev.at.y) < DOUBLE_TAP_PX
      ) {
        lastTap = null;
        set(toggleZoom(shownView, frame, tap), true);
      } else {
        lastTap = { at: tap, time: event.timeStamp };
      }
    };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (!frame) return;
      const step = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.height : 1;
      // A trackpad pinch arrives as a wheel with ctrl held, in small steps.
      const rate = event.ctrlKey ? 0.01 : 0.002;
      const scale = shownView.scale * Math.exp(-event.deltaY * step * rate);
      set(zoomAt(shownView, frame, pointAt(event), scale));
    };

    // Safari's own pinch zoom.
    const onGesture = (event: Event) => {
      event.preventDefault();
    };

    node.addEventListener('pointerdown', onDown);
    node.addEventListener('pointermove', onMove);
    node.addEventListener('pointerup', onUp);
    node.addEventListener('pointercancel', onUp);
    node.addEventListener('wheel', onWheel, { passive: false });
    node.addEventListener('gesturestart', onGesture);
    return () => {
      node.removeEventListener('pointerdown', onDown);
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerup', onUp);
      node.removeEventListener('pointercancel', onUp);
      node.removeEventListener('wheel', onWheel);
      node.removeEventListener('gesturestart', onGesture);
    };
  };

  const onLoad = (event: Event) => {
    const img = event.currentTarget as HTMLImageElement;
    natural = {
      url: img.getAttribute('src') ?? '',
      size: { width: img.naturalWidth, height: img.naturalHeight },
    };
  };

  const px = (n: number): string => `${String(n)}px`;
</script>

<dialog
  class="lightbox"
  aria-label={current === null || current.title === '' ? 'Image' : current.title}
  {@attach modal(image !== null, onClose, (value) => {
    shown = value ? image : null;
    view = null;
  })}
>
  {#if current}
    <div class="stage" class:zoomed={shownView.scale > 1} class:dragging {@attach gestures}>
      <div class="box" class:captioned={current.title !== ''} {@attach measure}></div>
      <img
        src={current.url}
        alt={current.title}
        draggable="false"
        class:easing
        class:ready={frame !== null}
        style:left={frame ? px(frame.centre.x - frame.base.width / 2) : undefined}
        style:top={frame ? px(frame.centre.y - frame.base.height / 2) : undefined}
        style:width={frame ? px(frame.base.width) : undefined}
        style:height={frame ? px(frame.base.height) : undefined}
        style:transform={`translate(${px(shownView.x)}, ${px(shownView.y)}) scale(${String(shownView.scale)})`}
        onload={onLoad}
      />
    </div>
    {#if current.title !== ''}<span class="caption">{current.title}</span>{/if}
    <button type="button" class="close" aria-label="Close" onclick={onClose}>
      <Icon icon={X} size={22} />
    </button>
  {/if}
</dialog>

<style>
  .lightbox {
    inset: 0;
    width: 100vw;
    max-width: none;
    height: 100dvh;
    max-height: none;
    margin: 0;
    padding: 0;
    border: 0;
    overflow: hidden;
    background: rgb(0 0 0 / 0.88);
  }

  .lightbox::backdrop {
    background: transparent;
  }

  .stage {
    position: absolute;
    inset: 0;
    overflow: hidden;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }

  .stage.zoomed {
    cursor: grab;
  }

  .stage.zoomed.dragging {
    cursor: grabbing;
  }

  /* Where the picture fits; measured, never seen. */
  .box {
    position: absolute;
    inset: calc(var(--safe-top) + var(--space-6)) var(--space-3)
      calc(var(--safe-bottom) + var(--space-3));
    visibility: hidden;
    pointer-events: none;
  }

  .box.captioned {
    bottom: calc(var(--safe-bottom) + var(--space-3) + 2.5rem);
  }

  img {
    position: absolute;
    max-width: none;
    max-height: none;
    border-radius: var(--radius-sm);
    transform-origin: center;
    visibility: hidden;
    pointer-events: none;
  }

  .stage.zoomed img {
    border-radius: 0;
  }

  img.ready {
    visibility: visible;
  }

  img.easing {
    transition: transform 200ms ease-out;
  }

  @media (prefers-reduced-motion: reduce) {
    img.easing {
      transition: none;
    }
  }

  .caption {
    position: absolute;
    right: var(--space-3);
    bottom: calc(var(--safe-bottom) + var(--space-3));
    left: var(--space-3);
    max-height: 2.5rem;
    overflow: hidden;
    color: rgb(255 255 255 / 0.85);
    font-size: var(--text-sm);
    text-align: center;
    text-shadow: 0 1px 2px rgb(0 0 0 / 0.8);
    overflow-wrap: anywhere;
    pointer-events: none;
  }

  .close {
    position: absolute;
    top: calc(var(--safe-top) + var(--space-2));
    right: var(--space-2);
    display: grid;
    place-items: center;
    width: 48px;
    height: 48px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: rgb(0 0 0 / 0.45);
    color: white;
    cursor: pointer;
  }
</style>
