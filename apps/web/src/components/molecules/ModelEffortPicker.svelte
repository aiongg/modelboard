<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import type { Effort, ModelOption } from '@modelboard/shared';
  import { tick, type Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { shortModelLabel } from '../../lib/core/modelLabel.ts';
  import type { RunChoice } from '../../lib/core/originalRun.ts';
  import ChipButton from '../atoms/ChipButton.svelte';
  import Icon from '../atoms/Icon.svelte';
  import Popover from '../atoms/Popover.svelte';

  interface Props {
    model: string;
    effort: Effort;
    models: readonly ModelOption[];
    /** Why the model can't be changed now, e.g. "m2 is offline": the chip is disabled. */
    blocked?: string | null | undefined;
    /** What the chat started on; a reset button shows while the current choice differs. */
    original?: RunChoice | null | undefined;
    onChange: (patch: { model?: string; effort?: Effort }) => void;
  }

  let { model, effort, models, blocked = null, original = null, onChange }: Props = $props();

  /** Model ids listed in the menu itself, in this order; the rest are under Other. */
  const MAIN_MODELS = ['opus', 'fable', 'sonnet', 'haiku'];

  let open = $state(false);
  let flyout = $state<'effort' | 'other' | null>(null);
  let anchor = $state<HTMLElement>();

  const current = $derived(models.find((m) => m.id === model));
  const displayName = $derived(current?.displayName ?? model);
  const efforts = $derived<readonly Effort[]>(current?.efforts ?? [effort]);

  const mainModels = $derived(MAIN_MODELS.flatMap((id) => models.filter((m) => m.id === id)));
  const otherModels = $derived(models.filter((m) => !MAIN_MODELS.includes(m.id)));
  const otherCurrent = $derived(otherModels.find((m) => m.id === model));

  const changed = $derived(
    original !== null && (original.model !== model || original.effort !== effort),
  );
  const showReset = $derived(changed && blocked === null);
  const originalName = $derived(
    original === null
      ? ''
      : (models.find((m) => m.id === original.model)?.displayName ?? original.model),
  );

  function reset() {
    if (original === null) return;
    onChange({
      ...(original.model !== model && { model: original.model }),
      ...(original.effort !== effort && { effort: original.effort }),
    });
  }

  function close() {
    open = false;
    flyout = null;
  }

  /** A mouse has already opened the flyout by hovering, so its click must not close it. */
  function pressRow(name: 'effort' | 'other', event: MouseEvent) {
    const mouse = 'pointerType' in event && event.pointerType === 'mouse';
    flyout = !mouse && flyout === name ? null : name;
  }

  function hoverRow(name: 'effort' | 'other' | null, event: PointerEvent) {
    if (event.pointerType === 'mouse') flyout = name;
  }

  /** Puts a side flyout where the screen has room; small screens show it inline instead. */
  const place: Attachment<HTMLElement> = (node) => {
    const row = node.parentElement;
    if (!row || window.matchMedia('(max-width: 600px)').matches) return;
    // The items are not in the list yet.
    void tick().then(() => {
      position(node, row);
    });
  };

  function position(node: HTMLElement, row: HTMLElement) {
    const rect = row.getBoundingClientRect();
    // The board may be zoomed.
    const scale = rect.width / row.offsetWidth;
    const fitsRight = rect.right + node.offsetWidth * scale <= window.innerWidth - 8;
    node.style[fitsRight ? 'left' : 'right'] = '100%';
    // The zoom controls cover the bottom of the screen.
    const below = window.innerHeight - rect.top - 60;
    const above = rect.bottom - 8;
    const up = node.scrollHeight * scale > below && above > below;
    node.style[up ? 'bottom' : 'top'] = '0';
    node.style.maxHeight = `${String((up ? above : below) / scale)}px`;
  }

  function pickModel(next: ModelOption) {
    flyout = null;
    if (next.id === model) return;
    onChange({
      model: next.id,
      ...(!next.efforts.includes(effort) && { effort: next.defaultEffort }),
    });
  }
</script>

{#snippet modelButton(option: ModelOption)}
  <button
    type="button"
    class="option"
    aria-pressed={option.id === model}
    onclick={() => {
      pickModel(option);
    }}
  >
    <span>{option.displayName}</span>
    {#if option.id === model}<Icon icon={Check} size={14} />{/if}
  </button>
{/snippet}

{#snippet effortList()}
  {#each efforts as option (option)}
    <li>
      <button
        type="button"
        class="option"
        aria-pressed={option === effort}
        onclick={() => {
          flyout = null;
          if (option !== effort) onChange({ effort: option });
        }}
      >
        <span>{option}</span>
        {#if option === effort}<Icon icon={Check} size={14} />{/if}
      </button>
    </li>
  {/each}
{/snippet}

{#snippet otherList()}
  {#each otherModels as option (option.id)}
    <li>{@render modelButton(option)}</li>
  {/each}
{/snippet}

{#snippet flyoutRow(
  name: 'effort' | 'other',
  label: string,
  value: string | undefined,
  items: Snippet,
)}
  <div
    class="row"
    role="presentation"
    onpointerenter={(event) => {
      hoverRow(name, event);
    }}
  >
    <button
      type="button"
      class="option"
      aria-expanded={flyout === name}
      onclick={(event) => {
        pressRow(name, event);
      }}
    >
      <span>{label}</span>
      <span class="value">
        {value}
        <Icon icon={ChevronRight} size={14} />
      </span>
    </button>
    {#if flyout === name}
      <ul class="list flyout" aria-label={label} {@attach place}>
        {@render items()}
      </ul>
    {/if}
  </div>
{/snippet}

<span class="picker" data-drag-ignore data-pan-ignore>
  <span class="anchor" class:changed={showReset} bind:this={anchor}>
    <ChipButton
      pressed={open}
      disabled={blocked !== null}
      aria-haspopup="dialog"
      title="Model and effort: {displayName} · {effort}{blocked === null ? '' : ` (${blocked})`}"
      aria-label="Model and effort: {displayName} · {effort}{blocked === null
        ? ''
        : ` (${blocked})`}"
      onclick={() => {
        open = !open;
        flyout = null;
      }}
    >
      <span class="text">{shortModelLabel(displayName, effort)}</span>
      <Icon icon={ChevronDown} size={12} />
    </ChipButton>
    {#if blocked !== null}<span class="blocked">{blocked}</span>{/if}
    {#if showReset && original !== null}
      {@const label = `Reset to ${originalName} · ${original.effort}`}
      <button type="button" class="reset" title={label} aria-label={label} onclick={reset}>
        <Icon icon={RotateCcw} size={14} />
      </button>
    {/if}
  </span>
  <Popover {open} {anchor} above width="260px" label="Model and effort" flyouts onClose={close}>
    <div class="body">
      <ul class="list" aria-label="Model">
        {#each mainModels as option (option.id)}
          <li
            onpointerenter={(event) => {
              hoverRow(null, event);
            }}
          >
            {@render modelButton(option)}
          </li>
        {/each}
      </ul>
      <hr class="separator" />
      {@render flyoutRow('effort', 'Effort', effort, effortList)}
      {#if otherModels.length > 0}
        <hr class="separator" />
        {@render flyoutRow('other', 'Other', otherCurrent?.displayName, otherList)}
      {/if}
    </div>
  </Popover>
</span>

<style>
  .picker {
    position: relative;
    display: inline-flex;
    min-width: 0;
  }

  /* The menu spans the row the chip is in. */
  @media (max-width: 600px) {
    .picker {
      position: static;
    }
  }

  .anchor {
    display: inline-flex;
    min-width: 0;
  }

  .text {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .anchor:has(.blocked) {
    align-items: center;
    gap: var(--space-1);
  }

  /* A changed choice: chip and reset button form one tinted pill, so the button reads as part of
     the picker. */
  .anchor.changed :global(.chip) {
    border-top-right-radius: 0;
    border-bottom-right-radius: 0;
    background: var(--color-accent-soft);
    color: var(--color-accent);
  }

  .reset {
    position: relative;
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    height: 24px;
    padding: 0 var(--space-2);
    border: none;
    border-left: 1px solid color-mix(in srgb, var(--color-accent) 30%, transparent);
    border-radius: 0 var(--radius-pill) var(--radius-pill) 0;
    background: var(--color-accent-soft);
    color: var(--color-accent);
    cursor: pointer;
  }

  /* The tap area grows to `--touch-min` like the chip's; the pill keeps its size. */
  .reset::after {
    content: '';
    position: absolute;
    inset: min(0px, (100% - var(--touch-min, 0px)) / 2);
  }

  .reset:hover {
    color: var(--color-accent-hover);
  }

  .blocked {
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-2);
  }

  @media (max-width: 600px) {
    .body {
      overflow-y: auto;
    }
  }

  .list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .separator {
    width: 100%;
    margin: 0;
    border: 0;
    border-top: 1px solid var(--color-border);
  }

  .row {
    position: relative;
  }

  .flyout {
    position: absolute;
    z-index: 1;
    width: 220px;
    padding: var(--space-2);
    overflow-y: auto;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface);
    box-shadow: var(--shadow-dialog);
  }

  .option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    min-height: max(var(--control-size-sm), var(--touch-min, 0px));
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .option:hover {
    background: var(--color-surface-hover);
  }

  .option[aria-pressed='true'] {
    color: var(--color-accent);
    font-weight: var(--weight-medium);
  }

  .option[aria-expanded='true'] {
    background: var(--color-surface-hover);
  }

  .value {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  @media (max-width: 600px) {
    .flyout {
      position: static;
      width: auto;
      padding: 0 0 0 var(--space-3);
      overflow: visible;
      border: 0;
      box-shadow: none;
    }
  }
</style>
