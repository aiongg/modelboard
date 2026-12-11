<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import type { Effort, ModelOption } from '@modelboard/shared';
  import ChipButton from '../atoms/ChipButton.svelte';
  import Icon from '../atoms/Icon.svelte';
  import Popover from '../atoms/Popover.svelte';

  interface Props {
    model: string;
    effort: Effort;
    models: readonly ModelOption[];
    /** The chat has turns, so a change rereads all of it. */
    warnReread: boolean;
    /** Leaves out the chevron, for narrow headers. */
    compact?: boolean;
    onChange: (patch: { model?: string; effort?: Effort }) => void;
  }

  let { model, effort, models, warnReread, compact = false, onChange }: Props = $props();

  let open = $state(false);
  let anchor = $state<HTMLElement>();

  const current = $derived(models.find((m) => m.id === model));
  const displayName = $derived(current?.displayName ?? model);
  const efforts = $derived<readonly Effort[]>(current?.efforts ?? [effort]);

  function pickModel(next: ModelOption) {
    if (next.id === model) return;
    onChange({
      model: next.id,
      ...(!next.efforts.includes(effort) && { effort: next.defaultEffort }),
    });
  }
</script>

<span class="picker" data-drag-ignore data-pan-ignore>
  <span class="anchor" bind:this={anchor}>
    <ChipButton
      pressed={open}
      aria-haspopup="dialog"
      title="Model and effort"
      onclick={() => {
        open = !open;
      }}
    >
      <span class="text">{displayName} · {effort}</span>
      {#if !compact}<Icon icon={ChevronDown} size={12} />{/if}
    </ChipButton>
  </span>
  <Popover
    {open}
    {anchor}
    align="end"
    width="260px"
    label="Model and effort"
    onClose={() => {
      open = false;
    }}
  >
    <div class="body">
      <p class="heading">Model</p>
      <ul class="models">
        {#each models as option (option.id)}
          <li>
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
          </li>
        {/each}
      </ul>
      <p class="heading">Effort</p>
      <div class="efforts" role="group" aria-label="Effort">
        {#each efforts as option (option)}
          <button
            type="button"
            class="effort"
            aria-pressed={option === effort}
            onclick={() => {
              if (option !== effort) onChange({ effort: option });
            }}
          >
            {option}
          </button>
        {/each}
      </div>
      {#if warnReread}
        <p class="warning">Switching rereads the whole chat and rebuilds the prompt cache.</p>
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

  .anchor {
    display: inline-flex;
    min-width: 0;
  }

  .text {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-2);
    overflow-y: auto;
  }

  .heading {
    margin: var(--space-1) var(--space-2) 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .models {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    min-height: var(--control-size-sm);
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

  .efforts {
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
    padding: 2px;
    margin: 0 var(--space-1);
    border-radius: var(--radius-sm);
    background: var(--color-surface-hover);
  }

  .effort {
    flex: 1;
    height: 28px;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .effort[aria-pressed='true'] {
    background: var(--color-surface);
    color: var(--color-ink);
    font-weight: var(--weight-medium);
    box-shadow: var(--shadow-panel);
  }

  .warning {
    margin: var(--space-1) var(--space-2) 0;
    color: var(--color-warning);
    font-size: var(--text-xs);
    line-height: 1.4;
  }
</style>
