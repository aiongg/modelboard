<script lang="ts">
  import QuoteIcon from '@lucide/svelte/icons/quote';
  import Icon from '../atoms/Icon.svelte';

  /** The bar under a code view that names the selected lines, with Clear and Quote. */
  interface Props {
    /** "Lines 41–43 selected". */
    label: string;
    /** "Quote lines 41–43". */
    quoteLabel: string;
    onClear?: (() => void) | undefined;
    /** Absent: no Quote button. */
    onQuote?: (() => void) | undefined;
  }

  let { label, quoteLabel, onClear, onQuote }: Props = $props();
</script>

<div class="lines-bar">
  <span class="label">{label}</span>
  {#if onClear}<button type="button" onclick={onClear}>Clear</button>{/if}
  {#if onQuote}
    <button type="button" class="quote" onclick={onQuote}>
      <Icon icon={QuoteIcon} size={14} />
      {quoteLabel}
    </button>
  {/if}
</div>

<style>
  .lines-bar {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex: none;
    padding: var(--space-1) var(--space-3);
    border-top: 1px solid var(--color-border);
    background: var(--color-accent-soft);
    font-size: var(--text-sm);
  }

  .label {
    flex: 1;
    min-width: 0;
  }

  button {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-height: 32px;
    padding: 0 var(--space-3);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  button.quote {
    border-color: var(--color-ink);
    background: var(--color-ink);
    color: var(--color-ink-inverse);
  }
</style>
