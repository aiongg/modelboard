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
</script>

<div class="map" role="group" aria-label="Board">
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

  /* A 10 px target around a 6 px dot. */
  .dot {
    position: relative;
    width: 10px;
    height: 8px;
    padding: 0;
    border: 0;
    background: none;
  }

  .dot::after {
    position: absolute;
    inset: 1px 2px;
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
