<script lang="ts">
  import Icon from '../atoms/Icon.svelte';
  import type { OverviewCardView } from '../types.ts';
  import AgentStatusBadge from './AgentStatusBadge.svelte';

  interface Props {
    view: OverviewCardView;
  }

  let { view }: Props = $props();

  /** Line height of the detail text, in screen pixels. */
  const LINE = 20;

  /** Height left for the detail; it shows only whole lines of it. */
  let room = $state(0);
  let textHeight = $state(0);
  const lines = $derived(Math.floor(room / LINE));
  /** A short detail takes only its own lines, so it sits right under the title. */
  const shown = $derived(Math.min(lines, Math.ceil(textHeight / LINE - 0.05)));
  /** A reply taller than its lines shows its end; a fade marks the cut at the top. */
  const cut = $derived(textHeight > lines * LINE + 1);
</script>

<!--
  Sized in screen pixels: the window counter-scales it, so its text keeps one size at any zoom.
  How much shows follows the card's size on screen; a very small one keeps only the title and
  its status colour.
-->
<div class="box">
  <div
    class="card {view.status?.activity ?? ''}"
    class:tinted={view.tint !== null}
    style:--card-tint={view.tint}
  >
    <div class="head">
      <span class="icon"><Icon icon={view.icon} size={18} /></span>
      <span class="title">{view.title}</span>
    </div>
    {#if view.subtitle}<p class="subtitle">{view.subtitle}</p>{/if}
    {#if view.status && view.status.activity !== 'idle'}
      <div class="status">
        <AgentStatusBadge
          activity={view.status.activity}
          status={view.status.status}
          turnStartedAt={view.status.turnStartedAt}
          showLabel
        />
      </div>
    {/if}
    {#if view.detail}
      <div class="room" bind:clientHeight={room}>
        {#if lines > 0}
          <p
            class="detail {view.detail.kind}"
            class:cut={view.detail.kind === 'reply' && cut}
            style:height="{shown * LINE}px"
            style:--lines={lines}
          >
            <span class="text" bind:clientHeight={textHeight}>{view.detail.text}</span>
          </p>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  /* The card's own size on screen decides how much of it shows. */
  .box {
    container-type: size;
    width: 100%;
    height: 100%;
    border-radius: inherit;
  }

  .card {
    --stripe: transparent;
    --wash: transparent;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    width: 100%;
    height: 100%;
    overflow: hidden;
    padding: var(--space-3) var(--space-3) var(--space-3) calc(var(--space-3) + 2px);
    border: 1px solid var(--color-border-strong);
    border-radius: inherit;
    background: linear-gradient(var(--wash), var(--wash)), var(--color-surface);
    box-shadow: inset 5px 0 0 var(--stripe);
    color: var(--color-ink);
    text-align: start;
  }

  .card.tinted {
    background: var(--card-tint);
    color: var(--note-ink);
  }

  .waiting {
    --stripe: var(--color-warning);
    --wash: var(--color-warning-soft);
  }

  .error {
    --stripe: var(--color-danger);
    --wash: var(--color-danger-soft);
  }

  .working {
    --stripe: var(--color-busy);
    --wash: var(--color-accent-soft);
  }

  .unread {
    --stripe: var(--color-success);
    --wash: var(--color-success-soft);
  }

  .head {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    flex: none;
    min-width: 0;
  }

  .icon {
    display: inline-grid;
    place-items: center;
    flex: none;
    height: 26px;
    color: var(--color-accent);
  }

  .tinted .icon {
    color: inherit;
    opacity: 0.6;
  }

  .title {
    display: -webkit-box;
    min-width: 0;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    font-size: 1.25rem;
    font-weight: 650;
    line-height: 26px;
    overflow-wrap: anywhere;
    hyphens: auto;
  }

  .subtitle {
    flex: none;
    margin: 0;
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: 0.875rem;
    line-height: 20px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tinted .subtitle {
    color: inherit;
  }

  .status {
    display: flex;
    flex: none;
  }

  .room {
    flex: 1;
    min-height: 0;
  }

  .detail {
    display: flex;
    flex-direction: column;
    margin: 0;
    overflow: hidden;
    font-size: 0.875rem;
    line-height: 20px;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }

  /* A reply shows its end; whole lines only, since the height is a multiple of the line. */
  .reply {
    justify-content: flex-end;
    color: var(--color-ink-muted);
  }

  .reply.cut {
    mask-image: linear-gradient(to bottom, transparent, #000 20px);
  }

  /* What waits for the user shows from its start. */
  .request .text {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: var(--lines);
    line-clamp: var(--lines);
    font-weight: var(--weight-medium);
  }

  .text {
    flex: none;
  }

  @container (max-width: 150px) {
    .title {
      font-size: 1rem;
      line-height: 22px;
    }

    .icon {
      display: none;
    }
  }

  @container (max-width: 90px) {
    .card {
      padding: var(--space-1) var(--space-1) var(--space-1) calc(var(--space-1) + 3px);
    }

    .title {
      font-size: 0.8125rem;
      line-height: 18px;
    }
  }

  /* Very small: the title and the status colour only. */
  @container (max-height: 110px) or (max-width: 110px) {
    .subtitle,
    .status,
    .room {
      display: none;
    }
  }
</style>
