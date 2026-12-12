<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { dismiss } from '../../lib/actions/dismiss.ts';
  import BottomSheet from './BottomSheet.svelte';

  interface Props {
    open: boolean;
    onClose: () => void;
    /** Accessible name of the popover. */
    label: string;
    /** The element that toggles the popover; presses on it don't count as outside. */
    anchor?: HTMLElement | undefined;
    /** Which edge of the parent the popover lines up with. */
    align?: 'start' | 'end';
    /** Opens upward, for toggles at the bottom of their surroundings. */
    above?: boolean;
    /** Preferred width, e.g. `280px`; never wider than the screen. */
    width?: string;
    /** Lets side menus extend past the popover on large screens. */
    flyouts?: boolean;
    /** Shows as a `BottomSheet` instead: the caller passes whether the layout is compact. */
    sheet?: boolean;
    /** The sheet's title; a popover shows none. */
    title?: string | undefined;
    children: Snippet;
  }

  let {
    open,
    onClose,
    label,
    anchor,
    align = 'start',
    above = false,
    width = '380px',
    flyouts = false,
    sheet = false,
    title,
    children,
  }: Props = $props();

  /** An upward popover scrolls rather than leave the top of the screen. */
  const fitAbove: Attachment<HTMLElement> = (node) => {
    const parent = node.offsetParent;
    if (!above || !(parent instanceof HTMLElement)) return;
    if (getComputedStyle(node).overflowY === 'visible') return;
    const rect = parent.getBoundingClientRect();
    // The board may be zoomed.
    const room = (rect.top - 12) / (rect.width / parent.offsetWidth);
    node.style.maxHeight = `${String(Math.min(520, room))}px`;
  };
</script>

{#if sheet}
  <BottomSheet {open} {onClose} {label} {title}>
    {@render children()}
  </BottomSheet>
{:else if open}
  <div
    class="popover"
    class:end={align === 'end'}
    class:above
    class:flyouts
    role="dialog"
    aria-label={label}
    style:--popover-width={width}
    {@attach dismiss(onClose, () => anchor)}
    {@attach fitAbove}
  >
    {@render children()}
  </div>
{/if}

<style>
  /* Placed below (or above) its positioned parent, aligned to the parent's left edge. */
  .popover {
    position: absolute;
    top: calc(100% + var(--space-2));
    left: 0;
    z-index: var(--z-tooltip);
    display: flex;
    flex-direction: column;
    width: min(var(--popover-width), calc(100vw - 16px));
    max-height: min(520px, calc(100dvh - 80px));
    overflow: hidden;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface);
    box-shadow: var(--shadow-dialog);
    cursor: auto;
    animation: pop-in var(--duration-fast) var(--ease-out);
  }

  .popover.end {
    left: auto;
    right: 0;
  }

  .popover.above {
    top: auto;
    bottom: calc(100% + var(--space-2));
  }

  @media (min-width: 601px) {
    .popover.flyouts {
      max-height: none;
      overflow: visible;
    }
  }

  /* Small screens: full width under the top bar instead of hanging off the anchor. */
  @media (max-width: 600px) {
    .popover,
    .popover.end {
      position: fixed;
      top: calc(var(--topbar-height) + var(--safe-top) + var(--space-1));
      left: var(--space-2);
      right: var(--space-2);
      width: auto;
    }

    /* Against the parent, so it follows the on-screen keyboard. */
    .popover.above {
      position: absolute;
      top: auto;
      left: 0;
      right: 0;
    }
  }

  @keyframes pop-in {
    from {
      opacity: 0;
      translate: 0 -4px;
    }
  }
</style>
