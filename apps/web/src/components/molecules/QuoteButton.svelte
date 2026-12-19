<script lang="ts">
  import QuoteIcon from '@lucide/svelte/icons/quote';
  import { MediaQuery } from 'svelte/reactivity';
  import { selectedQuote, type SelectedQuote } from '../../lib/actions/quoteSelection.ts';
  import type { Quote } from '../../lib/core/quotes.ts';
  import Icon from '../atoms/Icon.svelte';

  interface Props {
    /** Selections of quotable text inside it get the button. */
    root: HTMLElement | undefined;
    /** The button stays above this element's top, e.g. the composer. */
    floor?: HTMLElement | undefined;
    onQuote: (quote: Quote) => void;
  }

  let { root, floor, onQuote }: Props = $props();

  const coarse = new MediaQuery('(pointer: coarse)', false);
  /** Below the selection, clear of a phone's selection handles; its copy menu sits above. */
  const gap = $derived(coarse.current ? 30 : 8);
  const HEIGHT = 36;
  const HALF_WIDTH = 50;
  const EDGE = 8;

  let selected = $state<SelectedQuote | null>(null);
  /**
   * The selection a press on the button caught. A tap clears the page's selection before its
   * click, and the button stays until then, so the click does not reach what lies under it.
   */
  let held = $state<SelectedQuote | null>(null);
  const shown = $derived(held ?? selected);

  function update() {
    selected = root ? selectedQuote(root) : null;
  }

  const position = $derived.by(() => {
    if (!shown || !root) return null;
    const { rect, bounds } = shown;
    const area = root.getBoundingClientRect();
    const bottom = Math.min(area.bottom, floor?.getBoundingClientRect().top ?? area.bottom);
    if (rect.bottom < area.top || rect.top > bottom) return null;
    const top = Math.min(rect.bottom + gap, bottom - HEIGHT - EDGE);
    const centre = bounds.left + bounds.width / 2;
    const left = Math.min(
      Math.max(centre, area.left + HALF_WIDTH + EDGE),
      area.right - HALF_WIDTH - EDGE,
    );
    return { top, left };
  });

  // The selection moves with the page under it.
  $effect(() => {
    if (!selected) return;
    const options = { capture: true, passive: true } as const;
    window.addEventListener('scroll', update, options);
    window.addEventListener('resize', update, options);
    return () => {
      window.removeEventListener('scroll', update, options);
      window.removeEventListener('resize', update, options);
    };
  });

  function quote() {
    if (!shown) return;
    const { quote } = shown;
    held = null;
    selected = null;
    window.getSelection()?.removeAllRanges();
    onQuote(quote);
  }
</script>

<svelte:document onselectionchange={update} />

{#if position}
  <button
    type="button"
    class="quote-button"
    data-quote-button
    style:top="{position.top}px"
    style:left="{position.left}px"
    onpointerdown={(event) => {
      event.preventDefault();
      held = selected;
      // A press that never becomes a click lets the button go with the selection.
      setTimeout(() => {
        held = null;
      }, 1500);
    }}
    onpointercancel={() => {
      held = null;
    }}
    onclick={quote}
  >
    <Icon icon={QuoteIcon} size={14} />
    Quote
  </button>
{/if}

<style>
  .quote-button {
    position: fixed;
    z-index: var(--z-overlay);
    display: flex;
    align-items: center;
    gap: var(--space-1);
    height: 36px;
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--color-ink);
    box-shadow: var(--shadow-dialog);
    color: var(--color-ink-inverse);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    cursor: pointer;
    transform: translateX(-50%);
    -webkit-user-select: none;
    user-select: none;
    animation: rise var(--duration-fast) var(--ease-out);
  }

  /* A 48px tap area around the visible pill. */
  .quote-button::after {
    content: '';
    position: absolute;
    inset: -6px;
  }

  @keyframes rise {
    from {
      opacity: 0;
      transform: translate(-50%, 4px);
    }
  }
</style>
