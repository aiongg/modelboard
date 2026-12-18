<script lang="ts">
  import Clock from '@lucide/svelte/icons/clock-alert';
  import Gauge from '@lucide/svelte/icons/gauge';
  import MessageSquarePlus from '@lucide/svelte/icons/message-square-plus';
  import NotebookPen from '@lucide/svelte/icons/notebook-pen';
  import type { AgentContext, AgentUsage } from '@modelboard/shared';
  import { quotaView } from '../../lib/core/quota.ts';
  import {
    CACHE_TTL_MS,
    contextTone,
    formatCost,
    formatAge,
    formatElapsed,
    formatPercent,
    formatTokens,
    isCacheExpired,
  } from '../../lib/core/usage.ts';
  import Button from '../atoms/Button.svelte';
  import ChipButton from '../atoms/ChipButton.svelte';
  import Icon from '../atoms/Icon.svelte';
  import Popover from '../atoms/Popover.svelte';
  import type { PlanUsage } from '../types.ts';
  import QuotaDetails from './QuotaDetails.svelte';

  interface Props {
    lastActivityAt: string | null;
    usage: AgentUsage;
    context: AgentContext | null;
    /** Plan usage of the agent's account, when there is a reading. */
    quota?: PlanUsage | null;
    accountLabel?: string;
    /** False on previews: the badge is shown but does not open the breakdown. */
    interactive?: boolean;
    /** Asks the agent for a handoff now; without it the panel offers none. */
    onHandOff?: () => void;
    /** Why a handoff cannot be asked for now; null when it can. */
    handOffBlocked?: string | null;
    /** Picks the chat up in a new chat; without it the panel offers none. */
    onPickUp?: () => void;
    /** Why the chat cannot be picked up now; null when it can. */
    pickUpBlocked?: string | null;
  }

  let {
    lastActivityAt,
    usage,
    context,
    quota = null,
    accountLabel = '',
    interactive = true,
    onHandOff,
    handOffBlocked = null,
    onPickUp,
    pickUpBlocked = null,
  }: Props = $props();

  const TICK_MS = 30_000;

  let now = $state(Date.now());
  let open = $state(false);
  let anchor = $state<HTMLElement>();

  $effect(() => {
    const timer = setInterval(() => {
      now = Date.now();
    }, TICK_MS);
    return () => {
      clearInterval(timer);
    };
  });

  const expired = $derived(isCacheExpired(lastActivityAt, now));
  const tone = $derived(contextTone(lastActivityAt, context?.usedTokens ?? null, now));
  const quotaWarn = $derived(quota !== null && quotaView(quota.reading, now).warn);
  const text = $derived(
    lastActivityAt === null
      ? '—'
      : `${formatAge(now - Date.parse(lastActivityAt))} · ${formatTokens(context?.usedTokens ?? 0)}`,
  );
  const spoken = $derived(
    lastActivityAt === null
      ? '—'
      : `${formatElapsed(now - Date.parse(lastActivityAt))} · ${formatTokens(context?.usedTokens ?? 0)}`,
  );
  const tooltip = $derived(
    [
      expired
        ? `Cache expired: the prompt cache lasts ${String(CACHE_TTL_MS / 3_600_000)} hour, so the next message rereads the whole chat at full price.`
        : 'Last activity · context used',
      quotaWarn ? 'The account is near a plan usage limit.' : null,
    ]
      .filter((t) => t !== null)
      .join(' '),
  );
</script>

<!-- A badge that doesn't open is part of its window: presses on it tap, pan or select. -->
<span
  class="badge"
  data-drag-ignore={interactive ? '' : undefined}
  data-pan-ignore={interactive ? '' : undefined}
>
  <span class="anchor" bind:this={anchor}>
    <ChipButton
      {tone}
      pressed={open}
      disabled={!interactive}
      title={tooltip}
      aria-haspopup={interactive ? 'dialog' : undefined}
      aria-label="Usage: {spoken}{expired ? ', cache expired' : ''}{quotaWarn
        ? ', account near a usage limit'
        : ''}"
      onclick={() => {
        open = !open;
      }}
    >
      {#if expired}<Icon icon={Clock} size={12} />{/if}
      {#if quotaWarn}<Icon icon={Gauge} size={12} />{/if}
      {text}
    </ChipButton>
  </span>
  {#if interactive}
    <Popover
      {open}
      {anchor}
      above
      width="260px"
      label="Usage"
      onClose={() => {
        open = false;
      }}
    >
      <div class="body">
        {#if expired}
          <p class="expired">
            Cache expired. The prompt cache lasts 1 hour; the next message rereads the whole chat at
            full price.
          </p>
        {/if}
        <dl class="rows">
          <dt>Context</dt>
          <dd>
            {#if context}
              {formatTokens(context.usedTokens)} / {formatTokens(context.maxTokens)}
              <span class="muted">({formatPercent(context.usedTokens, context.maxTokens)})</span>
            {:else}
              —
            {/if}
          </dd>
          {#if context}
            <div class="meter" aria-hidden="true">
              <span
                style:width="{Math.min(
                  100,
                  (context.usedTokens / Math.max(1, context.maxTokens)) * 100,
                )}%"
              ></span>
            </div>
          {/if}
        </dl>
        <p class="heading">Session</p>
        <dl class="rows">
          <dt>Input</dt>
          <dd>{formatTokens(usage.inputTokens)}</dd>
          <dt>Output</dt>
          <dd>{formatTokens(usage.outputTokens)}</dd>
          <dt>Cache read</dt>
          <dd>{formatTokens(usage.cacheReadTokens)}</dd>
          <dt>Cache write</dt>
          <dd>{formatTokens(usage.cacheWriteTokens)}</dd>
          <dt>Cost</dt>
          <dd class="cost">{formatCost(usage.costUsd)}</dd>
        </dl>
        {#if quota}
          <p class="heading">Plan usage{accountLabel ? ` · ${accountLabel}` : ''}</p>
          <QuotaDetails usage={quota} {now} />
        {/if}
      </div>
      {#if onHandOff !== undefined || onPickUp !== undefined}
        <div class="actions">
          {#if onHandOff}
            <Button
              variant="outline"
              disabled={handOffBlocked !== null}
              title={handOffBlocked}
              onclick={() => {
                open = false;
                onHandOff();
              }}
            >
              <Icon icon={NotebookPen} size={14} />
              Hand off
            </Button>
          {/if}
          {#if onPickUp}
            <Button
              variant="outline"
              disabled={pickUpBlocked !== null}
              title={pickUpBlocked ?? 'Pick up in a new chat'}
              aria-label="Pick up in a new chat"
              onclick={() => {
                open = false;
                onPickUp();
              }}
            >
              <Icon icon={MessageSquarePlus} size={14} />
              Fresh
            </Button>
          {/if}
        </div>
      {/if}
    </Popover>
  {/if}
</span>

<style>
  .badge {
    position: relative;
    display: inline-flex;
    flex: none;
  }

  @media (max-width: 600px) {
    .badge {
      position: static;
    }
  }

  .anchor {
    display: inline-flex;
  }

  .badge :global(button:disabled) {
    pointer-events: none;
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    overflow-y: auto;
    font-size: var(--text-sm);
  }

  .heading {
    margin: var(--space-1) 0 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .rows {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: var(--space-1) var(--space-3);
    margin: 0;
  }

  dt {
    color: var(--color-ink-muted);
  }

  dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  .cost {
    font-weight: var(--weight-medium);
  }

  .muted {
    color: var(--color-ink-muted);
  }

  .meter {
    grid-column: 1 / -1;
    height: 4px;
    overflow: hidden;
    border-radius: var(--radius-pill);
    background: var(--color-surface-hover);
  }

  .meter span {
    display: block;
    height: 100%;
    background: var(--color-accent);
  }

  /* Outside the scrolling body, so a short panel still shows them. */
  .actions {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3) var(--space-3);
    border-top: 1px solid var(--color-border);
  }

  .expired {
    margin: 0;
    padding: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-warning-soft);
    color: var(--color-warning);
    font-size: var(--text-xs);
    line-height: 1.4;
  }
</style>
