<script lang="ts">
  import type { Snippet } from 'svelte';
  import { dismiss } from '../../lib/actions/dismiss.ts';

  interface Props {
    open: boolean;
    onClose: () => void;
    /** Accessible name of the popover. */
    label: string;
    /** The element that toggles the popover; presses on it don't count as outside. */
    anchor?: HTMLElement | undefined;
    /** Which edge of the parent the popover lines up with. */
    align?: 'start' | 'end';
    /** Preferred width, e.g. `280px`; never wider than the screen. */
    width?: string;
    /** Lets side menus extend past the popover on large screens. */
    flyouts?: boolean;
    children: Snippet;
  }

  let {
    open,
    onClose,
    label,
    anchor,
    align = 'start',
    width = '380px',
    flyouts = false,
    children,
  }: Props = $props();
</script>

{#if open}
  <div
    class="popover"
    class:end={align === 'end'}
    class:flyouts
    role="dialog"
    aria-label={label}
    style:--popover-width={width}
    {@attach dismiss(onClose, () => anchor)}
  >
    {@render children()}
  </div>
{/if}

<style>
  /* Placed below its positioned parent, aligned to the parent's left edge. */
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
  }

  @keyframes pop-in {
    from {
      opacity: 0;
      translate: 0 -4px;
    }
  }
</style>
