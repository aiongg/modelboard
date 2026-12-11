<script lang="ts">
  import type { UsageChartView } from '../types.ts';

  interface Props {
    chart: UsageChartView;
  }

  let { chart }: Props = $props();

  const HEIGHT = 160;
  /** Surface gap between stacked segments, in px. */
  const GAP = 2;

  // A pick belongs to one range, measure and stacking; another starts with nothing picked.
  const identity = $derived(`${chart.label}\n${chart.series.join()}`);
  let pick = $state<{ readonly of: string; readonly index: number | null } | null>(null);
  const selected = $derived(pick?.of === identity ? pick.index : null);
  const select = (index: number | null) => {
    pick = { of: identity, index };
  };

  const max = $derived(Math.max(0, ...chart.bars.map((b) => b.total)));
  const slot = $derived(chart.bars.length > 0 ? 100 / chart.bars.length : 100);
  /** Bar width as a share of its slot: thinner when there are many. */
  const fill = $derived(chart.bars.length > 40 ? 0.8 : 0.7);

  const segments = (parts: readonly number[]) => {
    const out: { series: number; y: number; h: number }[] = [];
    let top = HEIGHT;
    parts.forEach((v, series) => {
      const h = max > 0 ? (v / max) * HEIGHT : 0;
      if (h <= 0) return;
      top -= h;
      // Every segment but the bottom one gives up its lower edge for the gap.
      const gap = top + h < HEIGHT && h > GAP * 2 ? GAP : 0;
      if (h - gap >= 0.5) out.push({ series, y: top, h: h - gap });
    });
    return out;
  };

  const shown = $derived(selected === null ? null : (chart.bars[selected] ?? null));

  function onKeydown(event: KeyboardEvent) {
    const last = chart.bars.length - 1;
    if (last < 0) return;
    const at = selected ?? last + 1;
    const next =
      event.key === 'ArrowLeft'
        ? Math.max(0, at - 1)
        : event.key === 'ArrowRight'
          ? Math.min(last, selected === null ? last : at + 1)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    select(next);
  }
</script>

<div class="chart">
  <span class="max">{chart.max}</span>
  <!-- Arrow keys step through the bars like a slider; its value is the bar picked. -->
  <div
    class="plot"
    role="slider"
    tabindex="0"
    aria-label={chart.label}
    aria-valuemin={0}
    aria-valuemax={Math.max(0, chart.bars.length - 1)}
    aria-valuenow={selected ?? Math.max(0, chart.bars.length - 1)}
    aria-valuetext={shown?.readout ?? 'No bar picked'}
    onkeydown={onKeydown}
    onpointerleave={(event) => {
      if (event.pointerType === 'mouse') select(null);
    }}
  >
    <svg class="bars" height={HEIGHT} aria-hidden="true">
      <line class="base" x1="0" x2="100%" y1={HEIGHT - 0.5} y2={HEIGHT - 0.5} />
      {#each chart.bars as bar, i (bar.key)}
        <g class="bar" class:dim={selected !== null && selected !== i}>
          {#each segments(bar.parts) as s (s.series)}
            <rect
              class="s{s.series}"
              x="{i * slot + (slot * (1 - fill)) / 2}%"
              y={s.y}
              width="{slot * fill}%"
              height={s.h}
              rx="1"
            />
          {/each}
          <rect
            class="hit"
            x="{i * slot}%"
            y="0"
            width="{slot}%"
            height={HEIGHT}
            role="presentation"
            onpointerenter={(event) => {
              if (event.pointerType === 'mouse') select(i);
            }}
            onclick={() => {
              select(selected === i ? null : i);
            }}
          >
            <title>{bar.readout}</title>
          </rect>
        </g>
      {/each}
    </svg>
  </div>
  <div class="axis">
    <span>{chart.bars[0]?.label ?? ''}</span>
    <span>{chart.bars.at(-1)?.label ?? ''}</span>
  </div>
  <p class="readout" aria-live="polite">
    {shown ? shown.readout : 'Tap a bar for its numbers.'}
  </p>
  {#if chart.series.length > 1}
    <ul class="legend">
      {#each chart.series as name, i (name)}
        <li><i class="swatch s{i}"></i>{name}</li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  /* Categorical slots in fixed order, validated for colour-blind separation on both surfaces. */
  .chart {
    --series-0: #257de0;
    --series-1: #f47230;
    --series-2: #00b894;
    --series-3: #f2a600;
    --series-4: #ee7fac;
    display: grid;
    gap: var(--space-1);
  }

  @media (prefers-color-scheme: dark) {
    .chart {
      --series-0: #338ced;
      --series-1: #e76624;
      --series-2: #00a888;
      --series-3: #d28e05;
      --series-4: #e24d8b;
    }
  }

  .max {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
  }

  .plot {
    touch-action: pan-y;
  }

  .bars {
    display: block;
    width: 100%;
    overflow: visible;
  }

  .plot:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 4px;
    border-radius: var(--radius-sm);
  }

  .base {
    stroke: var(--color-border-strong);
    stroke-width: 1;
  }

  .bar {
    transition: opacity 120ms;
  }

  .bar.dim {
    opacity: 0.4;
  }

  .hit {
    fill: transparent;
    cursor: pointer;
  }

  .s0 {
    fill: var(--series-0);
    background: var(--series-0);
  }
  .s1 {
    fill: var(--series-1);
    background: var(--series-1);
  }
  .s2 {
    fill: var(--series-2);
    background: var(--series-2);
  }
  .s3 {
    fill: var(--series-3);
    background: var(--series-3);
  }
  .s4 {
    fill: var(--series-4);
    background: var(--series-4);
  }

  .axis {
    display: flex;
    justify-content: space-between;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .readout {
    min-height: 2.6em;
    margin: 0;
    font-size: var(--text-sm);
    font-variant-numeric: tabular-nums;
  }

  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    margin: 0;
    padding: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    list-style: none;
  }

  .legend li {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .swatch {
    width: 10px;
    height: 10px;
    border-radius: 2px;
  }
</style>
