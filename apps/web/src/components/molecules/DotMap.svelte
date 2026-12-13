<script lang="ts">
  import type { BoardDot } from '../../lib/core/boardNav.ts';

  /**
   * The board in miniature: one dot per slot, four to a row. Pinned items are filled, the shown
   * one is lit, gaps are hollow; a filled dot goes to its item.
   */
  interface Props {
    rows: readonly (readonly BoardDot[])[];
    /** What the item in a slot is called, for its dot's label. */
    labelOf: (index: number) => string;
    onGo: (index: number) => void;
  }

  let { rows, labelOf, onGo }: Props = $props();

  /** Rows of 8 px fit the header four at a time; a taller board gets smaller dots. */
  const dotHeight = $derived(Math.max(3, Math.min(8, Math.floor(40 / rows.length) - 2)));
</script>

<div class="map" role="group" aria-label="Board" style:--dot-height="{dotHeight}px">
  {#each rows as row, r (r)}
    <div class="row">
      {#each row as dot (dot.index)}
        {#if dot.filled && !dot.current}
          <button
            type="button"
            class="dot filled"
            aria-label={labelOf(dot.index)}
            title={labelOf(dot.index)}
            onclick={() => {
              onGo(dot.index);
            }}
          ></button>
        {:else}
          <span
            class="dot"
            class:filled={dot.filled}
            class:current={dot.current}
            aria-current={dot.current ? 'true' : undefined}
            aria-hidden={dot.current ? undefined : 'true'}
            aria-label={dot.current ? labelOf(dot.index) : undefined}
            data-strip-dot={dot.current ? '' : undefined}
          ></span>
        {/if}
      {/each}
    </div>
  {/each}
</div>

<style>
  .map {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 2px;
    max-height: calc(var(--header-height) - var(--space-2));
    overflow: hidden;
    padding: 0 var(--space-1);
  }

  .row {
    display: flex;
    gap: 2px;
  }

  /* A dot of up to 6 px, with a little room around it to click. */
  .dot {
    position: relative;
    width: calc(var(--dot-height) + 2px);
    height: var(--dot-height);
    padding: 0;
    border: 0;
    background: none;
  }

  .dot::after {
    position: absolute;
    top: 50%;
    left: 50%;
    width: min(6px, var(--dot-height));
    aspect-ratio: 1;
    box-sizing: border-box;
    translate: -50% -50%;
    border: 1px solid var(--color-border-strong);
    border-radius: 50%;
    content: '';
  }

  .dot.filled::after {
    border-color: transparent;
    background: var(--color-ink-muted);
  }

  .dot.current::after {
    border-color: transparent;
    background: var(--color-accent);
    box-shadow: 0 0 0 1px var(--color-accent-soft);
  }

  button.dot {
    cursor: pointer;
  }

  button.dot:hover::after {
    background: var(--color-ink);
  }
</style>
