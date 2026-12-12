<script lang="ts">
  import { isOverlayOpen } from '../../lib/actions/keyboard.ts';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import MessageSquarePlus from '@lucide/svelte/icons/message-square-plus';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import HistoryChunkCard from '../molecules/HistoryChunkCard.svelte';
  import type { HistoryChunkView, HistoryHeaderView, HistoryLinkView } from '../types.ts';

  interface Props {
    /** null while loading. */
    header: HistoryHeaderView | null;
    error: string | null;
    chunks: readonly HistoryChunkView[];
    /** Chunks before the first one shown. */
    before: number;
    /** Chunks after the last one shown. */
    after: number;
    loadingEarlier: boolean;
    loadingLater: boolean;
    pageError: string | null;
    onEarlier: () => void;
    onLater: () => void;
    onSimilar: (seq: number) => void;
    onSelect: (seq: number) => void;
    /** The selected chunks, as `3–7`; null when none. */
    selection: string | null;
    onClearSelection: () => void;
    /** Starts a new chat with the conversation, or the selection, as context; absent when it can't. */
    onContinue?: (() => void) | undefined;
    /** Why continuing is not offered or failed. */
    continueNote: string | null;
    continuing: boolean;
    onBack: () => void;
    onRetry: () => void;
  }

  let {
    header,
    error,
    chunks,
    before,
    after,
    loadingEarlier,
    loadingLater,
    pageError,
    onEarlier,
    onLater,
    onSimilar,
    onSelect,
    selection,
    onClearSelection,
    onContinue,
    continueNote,
    continuing,
    onBack,
    onRetry,
  }: Props = $props();

  let scroller = $state<HTMLElement>();

  /** The distance from the bottom to keep while earlier chunks load above what is on screen. */
  let anchor: number | null = null;

  function showEarlier() {
    anchor = scroller ? scroller.scrollHeight - scroller.scrollTop : 0;
    onEarlier();
  }

  // Runs once the earlier chunks are in the DOM.
  $effect(() => {
    if (loadingEarlier || anchor === null) return;
    if (scroller) scroller.scrollTop = scroller.scrollHeight - anchor;
    anchor = null;
  });

  function onKeydown(event: KeyboardEvent) {
    // A dialog over the screen (similar conversations) takes its own Escape.
    if (event.key !== 'Escape' || event.defaultPrevented || isOverlayOpen()) return;
    event.preventDefault();
    onBack();
  }
</script>

{#snippet links(label: string, items: readonly HistoryLinkView[])}
  {#if items.length > 0}
    <div class="links">
      <h2 class="label">{label}</h2>
      <ul>
        {#each items as link (link.key)}
          <li>
            {#if link.onOpen}
              <button type="button" class="link" onclick={link.onOpen}>{link.label}</button>
            {:else}
              <span class="unlinked">{link.label}</span>
            {/if}
            {#if link.detail !== ''}<span class="detail">{link.detail}</span>{/if}
          </li>
        {/each}
      </ul>
    </div>
  {/if}
{/snippet}

<svelte:window onkeydown={onKeydown} />

<section class="screen" aria-label="Conversation">
  <header class="bar">
    <IconButton icon={ArrowLeft} label="Back" onclick={onBack} />
    <span class="bar-title">{header?.title ?? 'Conversation'}</span>
    {#if onContinue}
      <Button
        variant="primary"
        disabled={continuing}
        title={selection === null
          ? 'Start a new chat with this conversation as context'
          : 'Start a new chat with the selected parts as context'}
        onclick={onContinue}
      >
        {#if continuing}<Spinner size={14} />{:else}<Icon icon={MessageSquarePlus} size={16} />{/if}
        Continue
      </Button>
    {/if}
  </header>

  <div class="body" data-scroll-region bind:this={scroller}>
    {#if error}
      <div class="problem" role="alert">
        <p>{error}</p>
        <Button variant="outline" onclick={onRetry}>Try again</Button>
      </div>
    {:else if header === null}
      <p class="status"><Spinner size={14} /> Loading…</p>
    {:else}
      <div class="head">
        <h1 class="title">{header.title}</h1>
        {#if header.facts.length > 0}
          <p class="facts">{header.facts.join(' · ')}</p>
        {/if}
        {#if header.missing}
          <p class="facts">The transcript file is gone; this is the indexed copy.</p>
        {/if}
        <dl class="stats">
          {#each header.stats as stat (stat.label)}
            <div class="stat">
              <dt>{stat.label}</dt>
              <dd>{stat.value}</dd>
            </div>
          {/each}
        </dl>
        {#if header.parent}{@render links('Main conversation', [header.parent])}{/if}
        {@render links('Earlier', header.earlier)}
        {@render links('Later', header.later)}
        {#if header.subagents.length > 0}
          <details class="subagents">
            <summary class="label">Subagents ({header.subagents.length})</summary>
            {@render links('', header.subagents)}
          </details>
        {/if}
        {#if continueNote}<p class="facts" role="status">{continueNote}</p>{/if}
      </div>

      {#if before > 0}
        <div class="more">
          <Button variant="outline" disabled={loadingEarlier} onclick={showEarlier}>
            {#if loadingEarlier}<Spinner size={14} />{/if}
            Show earlier ({before})
          </Button>
        </div>
      {/if}
      {#each chunks as chunk (chunk.seq)}
        <HistoryChunkCard
          {chunk}
          onSimilar={() => {
            onSimilar(chunk.seq);
          }}
          onSelect={() => {
            onSelect(chunk.seq);
          }}
        />
      {/each}
      {#if pageError}<p class="status" role="alert">{pageError}</p>{/if}
      {#if after > 0}
        <div class="more">
          <Button variant="outline" disabled={loadingLater} onclick={onLater}>
            {#if loadingLater}<Spinner size={14} />{/if}
            Show later ({after})
          </Button>
        </div>
      {:else if chunks.length > 0}
        <p class="status end">End of the conversation</p>
      {/if}
    {/if}
  </div>

  {#if selection !== null}
    <div class="selection" role="status">
      <span>Selected {selection}</span>
      <Button onclick={onClearSelection}>Clear</Button>
    </div>
  {/if}
</section>

<style>
  .screen {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    width: 100%;
    max-width: 840px;
    margin: 0 auto;
  }

  .bar {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-2);
    min-height: 56px;
    padding: 0 var(--space-2);
    border-bottom: 1px solid var(--color-border);
  }

  .bar-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-2);
    min-height: 0;
    padding-bottom: calc(var(--space-5) + var(--safe-bottom));
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .head {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4) var(--space-4) var(--space-2);
  }

  .title {
    margin: 0;
    font-size: 1.375rem;
    font-weight: var(--weight-medium);
    line-height: 1.25;
    overflow-wrap: anywhere;
  }

  .facts {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    overflow-wrap: anywhere;
  }

  .stats {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: 1px;
    margin: 0;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .stat {
    padding: var(--space-2) var(--space-3);
    box-shadow: 0 0 0 1px var(--color-border);
  }

  dt,
  .label {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .links ul {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: var(--space-1) 0 0;
    padding: 0;
    list-style: none;
  }

  .links li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 var(--space-2);
  }

  .link {
    min-height: 32px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-accent);
    font: inherit;
    text-align: left;
    text-decoration: underline;
    cursor: pointer;
  }

  .detail {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .subagents summary {
    min-height: 32px;
    cursor: pointer;
  }

  .more {
    display: flex;
    justify-content: center;
    padding: var(--space-2);
  }

  .status {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: 0;
    padding: var(--space-3) var(--space-4);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .end {
    justify-content: center;
  }

  .problem {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
    padding: var(--space-4);
  }

  .problem p {
    margin: 0;
  }

  .selection {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-4) calc(var(--space-2) + var(--safe-bottom));
    border-top: 1px solid var(--color-border);
    font-size: var(--text-sm);
  }
</style>
