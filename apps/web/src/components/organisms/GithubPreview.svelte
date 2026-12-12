<script lang="ts">
  import GitPullRequest from '@lucide/svelte/icons/git-pull-request';
  import type { GithubItemInfo } from '@modelboard/shared';
  import { poll } from '../../lib/actions/poll.ts';
  import { tap } from '../../lib/actions/tap.ts';
  import { stateLabel } from '../../lib/core/github.ts';
  import type { GithubView } from '../../lib/state/githubStore.svelte.ts';
  import Icon from '../atoms/Icon.svelte';
  import type { WindowControls } from '../types.ts';

  interface Props {
    repo: string;
    /** The saved title; the repository shows when absent. */
    title?: string | undefined;
    items: readonly number[];
    view: GithubView;
    controls: WindowControls;
    onRefresh: () => void;
    /** A tap (not a drag): open the window full screen. */
    onOpen: () => void;
  }

  let { repo, title, items, view, controls, onRefresh, onOpen }: Props = $props();

  // Loads on mount and when the repository or the numbers change: `onRefresh` reads them.
  $effect(() => {
    onRefresh();
  });

  const infoByNumber = $derived(
    new Map(view.response?.ok ? view.response.items.map((i) => [i.number, i]) : []),
  );
  const problem = $derived(view.response?.ok === false ? view.response.message : view.networkError);

  const ciOf = (info: GithubItemInfo | undefined) =>
    info?.type === 'pull_request' && info.ci.state !== 'none' ? info.ci.state : null;
</script>

<!-- A tap anywhere opens the window; a drag pans the board. -->
<article
  class="preview"
  class:dragging={controls.dragging}
  aria-label="GitHub: {title ?? repo}"
  {@attach tap(onOpen)}
  {@attach poll(onRefresh, 60_000)}
>
  <div class="content">
    <header class="header">
      <span class="handle"><Icon icon={GitPullRequest} size={16} /></span>
      <span class="title">{title ?? repo}</span>
    </header>
    {#if problem !== null}
      <p class="problem">{problem}</p>
    {/if}
    <ul class="list">
      {#each items as number (number)}
        {@const info = infoByNumber.get(number)}
        {@const state = info ? stateLabel(info) : null}
        {@const ci = ciOf(info)}
        <li class="row">
          <span class="number">#{number}</span>
          {#if state}<span class="state" data-tone={state.tone}>{state.text}</span>{/if}
          {#if ci}<span class="dot" data-ci={ci} role="img" aria-label="Checks {ci}"></span>{/if}
        </li>
      {:else}
        <li class="row muted">No items yet</li>
      {/each}
    </ul>
  </div>
  <button type="button" class="open" onclick={onOpen}>Open GitHub window</button>
</article>

<style>
  .preview {
    --github-merged: color-mix(in srgb, var(--color-accent) 55%, var(--color-danger));
    position: relative;
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-window);
    background: var(--color-surface);
    color: var(--color-ink);
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
  }

  .content {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    zoom: var(--board-preview-zoom);
  }

  .header {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    height: var(--window-header-height);
    padding: 0 var(--space-1) 0 var(--space-2);
    border-bottom: 1px solid var(--color-border);
  }

  .handle {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 26px;
    height: 26px;
    border-radius: var(--radius-sm);
    background: var(--color-surface-hover);
  }

  .title {
    min-width: 0;
    overflow: hidden;
    padding: 0 var(--space-1);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .problem {
    margin: 0;
    padding: var(--space-1) var(--space-3);
    background: var(--color-danger-soft);
    color: var(--color-danger);
    font-size: var(--text-xs);
  }

  .list {
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: var(--space-2) 0;
    overflow: hidden;
    list-style: none;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-3);
    font-size: var(--text-sm);
  }

  .muted {
    color: var(--color-ink-muted);
  }

  .number {
    font-weight: var(--weight-medium);
  }

  .state {
    font-size: var(--text-xs);
    color: var(--color-ink-muted);
  }

  .state[data-tone='open'] {
    color: var(--color-success);
  }

  .state[data-tone='closed'] {
    color: var(--color-danger);
  }

  .state[data-tone='merged'] {
    color: var(--github-merged);
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--color-ink-muted);
  }

  .dot[data-ci='passing'] {
    background: var(--color-success);
  }

  .dot[data-ci='failing'] {
    background: var(--color-danger);
  }

  .dot[data-ci='pending'] {
    background: var(--color-warning);
  }

  /* For keyboard and screen-reader users; pointers tap anywhere on the preview. */
  .open {
    position: absolute;
    bottom: var(--space-2);
    right: var(--space-2);
    opacity: 0;
    pointer-events: none;
  }

  .open:focus-visible {
    opacity: 1;
  }
</style>
