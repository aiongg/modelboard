<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
  import { isOverlayOpen } from '../../lib/actions/keyboard.ts';
  import type {
    UsageInput,
    UsageMeasure,
    UsageRange,
    UsageStack,
  } from '../../lib/core/usageReport.ts';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Select from '../atoms/Select.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import TextInput from '../atoms/TextInput.svelte';
  import UsageBars from '../molecules/UsageBars.svelte';
  import UsageTable from '../molecules/UsageTable.svelte';
  import type { SelectOption, UsageChartView, UsageSectionView, UsageTileView } from '../types.ts';

  interface Props {
    input: UsageInput;
    onInput: (patch: Partial<UsageInput>) => void;
    /** Project keys with names, and account names, the filters offer. */
    projects: readonly SelectOption[];
    accounts: readonly SelectOption[];
    measure: UsageMeasure;
    onMeasure: (measure: UsageMeasure) => void;
    stack: UsageStack;
    onStack: (stack: UsageStack) => void;
    /** Null until some machine has answered. */
    tiles: readonly UsageTileView[] | null;
    chart: UsageChartView | null;
    /** Tokens per hour, stacked on its own; null without hourly data. */
    hourChart: UsageChartView | null;
    hourStack: UsageStack;
    onHourStack: (stack: UsageStack) => void;
    sections: readonly UsageSectionView[];
    /** Why a machine could not answer. */
    notes: readonly { readonly key: string; readonly text: string }[];
    /** Some machine has not answered yet. */
    loading: boolean;
    /** What the dollars mean, under everything. */
    footnote: string | null;
    onRefresh: () => void;
    onClose: () => void;
  }

  let {
    input,
    onInput,
    projects,
    accounts,
    measure,
    onMeasure,
    stack,
    onStack,
    tiles,
    chart,
    hourChart,
    hourStack,
    onHourStack,
    sections,
    notes,
    loading,
    footnote,
    onRefresh,
    onClose,
  }: Props = $props();

  const RANGES: readonly { range: UsageRange; label: string }[] = [
    { range: 'today', label: 'Today' },
    { range: '7d', label: '7 days' },
    { range: '30d', label: '30 days' },
    { range: 'all', label: 'All' },
    { range: 'custom', label: 'Dates' },
  ];

  const STACKS: readonly { value: UsageStack; label: string }[] = [
    { value: 'kind', label: 'By kind' },
    { value: 'model', label: 'By model' },
  ];

  const filterCount = $derived([input.project, input.account].filter((v) => v !== '').length);
  let filtersOpen = $state(false);

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || isOverlayOpen()) return;
    event.preventDefault();
    onClose();
  }
</script>

<svelte:window onkeydown={onKeydown} />

{#snippet toggle<T extends string>(
  label: string,
  options: readonly { value: T; label: string }[],
  value: T,
  onPick: (value: T) => void,
)}
  <div class="toggle" role="group" aria-label={label}>
    {#each options as option (option.value)}
      <button
        type="button"
        aria-pressed={value === option.value}
        onclick={() => {
          onPick(option.value);
        }}
      >
        {option.label}
      </button>
    {/each}
  </div>
{/snippet}

<section class="screen" aria-label="Usage">
  <header class="header">
    <IconButton icon={ArrowLeft} label="Close usage" onclick={onClose} />
    <h1 class="title">Usage</h1>
    {#if loading}<Spinner size={16} label="Loading usage" />{/if}
    <IconButton icon={RefreshCw} label="Load again" onclick={onRefresh} />
  </header>

  <div class="controls">
    <div class="row">
      {@render toggle(
        'Range',
        RANGES.map((r) => ({ value: r.range, label: r.label })),
        input.range,
        (range: UsageRange) => {
          onInput({ range });
        },
      )}
      <button
        type="button"
        class="filters-toggle"
        aria-expanded={filtersOpen}
        aria-controls="usage-filters"
        aria-label="Filters"
        onclick={() => {
          filtersOpen = !filtersOpen;
        }}
      >
        <Icon icon={SlidersHorizontal} size={16} />
        {#if filterCount > 0}<span class="count">{filterCount}</span>{/if}
      </button>
    </div>
    {#if input.range === 'custom'}
      <div class="pair">
        <label class="field">
          <span class="label">From</span>
          <TextInput
            type="date"
            bind:value={
              () => input.since,
              (since: string) => {
                onInput({ since });
              }
            }
          />
        </label>
        <label class="field">
          <span class="label">To</span>
          <TextInput
            type="date"
            bind:value={
              () => input.until,
              (until: string) => {
                onInput({ until });
              }
            }
          />
        </label>
      </div>
    {/if}
    {#if filtersOpen}
      <div class="pair" id="usage-filters">
        <label class="field">
          <span class="label">Project</span>
          <Select
            value={input.project}
            options={[{ value: '', label: 'All projects' }, ...projects]}
            onChange={(project: string) => {
              onInput({ project });
            }}
          />
        </label>
        <label class="field">
          <span class="label">Account</span>
          <Select
            value={input.account}
            options={[{ value: '', label: 'All accounts' }, ...accounts]}
            onChange={(account: string) => {
              onInput({ account });
            }}
          />
        </label>
        {#if filterCount > 0}
          <Button
            onclick={() => {
              onInput({ project: '', account: '' });
            }}
          >
            Clear filters
          </Button>
        {/if}
      </div>
    {/if}
  </div>

  <div class="body" data-scroll-region>
    {#each notes as note (note.key)}
      <p class="note" role="alert">{note.text}</p>
    {/each}

    {#if tiles === null}
      {#if loading}
        <p class="status"><Spinner size={14} /> Loading usage…</p>
      {/if}
    {:else}
      <dl class="tiles">
        {#each tiles as tile (tile.label)}
          <div class="tile">
            <dt>{tile.label}</dt>
            <dd>{tile.value}</dd>
            <dd class="tile-detail">{tile.detail}</dd>
          </div>
        {/each}
      </dl>

      {#if chart}
        <section class="card" aria-labelledby="usage-chart">
          <div class="card-head">
            <h2 class="card-title" id="usage-chart">{chart.title}</h2>
            {@render toggle(
              'Measure',
              [
                { value: 'cost', label: '$' },
                { value: 'tokens', label: 'Tokens' },
              ],
              measure,
              onMeasure,
            )}
          </div>
          {@render toggle('Stack by', STACKS, stack, onStack)}
          <UsageBars {chart} />
        </section>
      {/if}

      {#if hourChart}
        <section class="card" aria-labelledby="usage-hour-chart">
          <h2 class="card-title" id="usage-hour-chart">{hourChart.title}</h2>
          {@render toggle('Stack by', STACKS, hourStack, onHourStack)}
          <UsageBars chart={hourChart} />
        </section>
      {/if}

      {#each sections as section (section.key)}
        <UsageTable {section} />
      {/each}

      {#if footnote}<p class="footnote">{footnote}</p>{/if}
    {/if}
  </div>
</section>

<style>
  .screen {
    --touch-min: 44px;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    width: 100%;
    max-width: 840px;
    margin: 0 auto;
  }

  .header {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    min-height: 56px;
    padding: 0 var(--space-2);
  }

  .title {
    flex: 1;
    margin: 0;
    font-size: 1.25rem;
    font-weight: var(--weight-medium);
  }

  .controls {
    display: grid;
    flex: none;
    gap: var(--space-2);
    padding: 0 var(--space-4) var(--space-3);
    border-bottom: 1px solid var(--color-border);
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  button {
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .toggle {
    display: inline-flex;
    min-width: 0;
    padding: 2px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-pill);
  }

  .toggle button {
    min-height: 36px;
    padding: 0 var(--space-2);
    border-radius: var(--radius-pill);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    white-space: nowrap;
  }

  .toggle button[aria-pressed='true'] {
    background: var(--color-accent-soft);
    color: var(--color-ink);
    font-weight: var(--weight-medium);
  }

  /* Five ranges and the filters button have to fit a 360px screen. */
  @media (max-width: 420px) {
    .row {
      margin: 0 calc(var(--space-2) * -1);
    }

    .row .toggle button {
      padding: 0 var(--space-1);
    }
  }

  .filters-toggle {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    gap: var(--space-1);
    min-width: var(--touch-min);
    min-height: var(--touch-min);
    border-radius: var(--radius-sm);
    color: var(--color-ink-muted);
  }

  .filters-toggle:hover,
  .filters-toggle[aria-expanded='true'] {
    background: var(--color-surface-hover);
    color: var(--color-ink);
  }

  .count {
    display: inline-grid;
    place-items: center;
    min-width: 18px;
    height: 18px;
    border-radius: var(--radius-pill);
    background: var(--color-accent);
    color: var(--color-ink-inverse);
    font-size: var(--text-xs);
  }

  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-2);
  }

  .pair > :global(button) {
    grid-column: 1 / -1;
  }

  .field {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  .field :global(select),
  .field :global(input) {
    min-height: var(--touch-min);
  }

  .label {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-3);
    min-height: 0;
    padding: var(--space-3) var(--space-4) calc(var(--space-5) + var(--safe-bottom));
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .status {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .note {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--color-warning);
    border-radius: var(--radius-md);
    background: var(--color-warning-soft);
    font-size: var(--text-sm);
  }

  .tiles {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-2);
    margin: 0;
  }

  .tile {
    display: grid;
    gap: 2px;
    padding: var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
  }

  .tile dt {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .tile dd {
    margin: 0;
    font-size: 1.5rem;
    font-weight: var(--weight-medium);
    font-variant-numeric: tabular-nums;
  }

  .tile .tile-detail {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: normal;
  }

  .card {
    display: grid;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
  }

  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .card-title {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .card > .toggle {
    justify-self: start;
  }

  .footnote {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  @media (min-width: 768px) {
    .tiles {
      grid-template-columns: repeat(4, 1fr);
    }
  }
</style>
