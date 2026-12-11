<script lang="ts">
  import type { Snippet } from 'svelte';
  import Kbd from './Kbd.svelte';

  interface Props {
    text: string;
    /** Keyboard shortcut shown next to the text. */
    shortcut?: string | undefined;
    placement?: 'right' | 'top';
    children: Snippet;
  }

  let { text, shortcut, placement = 'right', children }: Props = $props();
</script>

<!-- Visual only: the trigger carries the accessible name and aria-keyshortcuts. -->
<span class="host">
  {@render children()}
  <span class="tip {placement}" aria-hidden="true">
    {text}
    {#if shortcut}<Kbd keys={shortcut} />{/if}
  </span>
</span>

<style>
  .host {
    position: relative;
    display: inline-flex;
  }

  .tip {
    position: absolute;
    z-index: var(--z-tooltip);
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-tooltip-bg);
    color: var(--color-tooltip-ink);
    font-size: var(--text-xs);
    white-space: nowrap;
    pointer-events: none;
    opacity: 0;
    transition: opacity var(--duration-fast) var(--ease-out);
  }

  .tip.right {
    left: calc(100% + var(--space-3));
    top: 50%;
    translate: 0 -50%;
  }

  .tip.top {
    bottom: calc(100% + var(--space-2));
    left: 50%;
    translate: -50% 0;
  }

  @media (hover: hover) {
    .host:hover .tip {
      opacity: 1;
      transition-delay: 300ms;
    }
  }

  .host:has(:focus-visible) .tip {
    opacity: 1;
  }
</style>
