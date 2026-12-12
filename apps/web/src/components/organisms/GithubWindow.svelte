<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import GitPullRequest from '@lucide/svelte/icons/git-pull-request';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import X from '@lucide/svelte/icons/x';
  import { githubRepoUrl } from '@modelboard/shared';
  import { poll } from '../../lib/actions/poll.ts';
  import { addItemNumbers } from '../../lib/core/github.ts';
  import type { GithubView } from '../../lib/state/githubStore.svelte.ts';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import GithubItemRow from '../molecules/GithubItemRow.svelte';
  import type { WindowControls } from '../types.ts';
  import MaximizeButton from '../molecules/MaximizeButton.svelte';

  interface Props {
    repo: string;
    items: readonly number[];
    view: GithubView;
    /** From the `BoardWindow` around the window; null full screen. */
    controls: WindowControls | null;
    onRefresh: () => void;
    onItemsChange: (items: number[]) => void;
    /** Full screen only. */
    onBack?: (() => void) | undefined;
    onClose: () => void;
  }

  let { repo, items, view, controls, onRefresh, onItemsChange, onBack, onClose }: Props = $props();

  const POLL_MS = 60_000;

  let typed = $state('');

  // Loads on mount and when the repository or the numbers change: `onRefresh` reads them.
  $effect(() => {
    onRefresh();
  });

  const infoByNumber = $derived(
    new Map(view.response?.ok ? view.response.items.map((i) => [i.number, i]) : []),
  );
  const problem = $derived(view.response?.ok === false ? view.response.message : view.networkError);

  function add(event: SubmitEvent) {
    event.preventDefault();
    const next = addItemNumbers(items, typed);
    typed = '';
    if (next.length !== items.length) onItemsChange(next);
  }

  const ARROWS: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };

  function onHandleKeydown(event: KeyboardEvent) {
    const move = ARROWS[event.key];
    if (!move || !controls) return;
    event.preventDefault();
    controls.nudge(move[0] * (event.shiftKey ? 4 : 1), move[1] * (event.shiftKey ? 4 : 1));
  }
</script>

<section
  class="github"
  class:dragging={controls?.dragging}
  class:active={controls?.active}
  aria-label="GitHub: {repo}"
  {@attach poll(onRefresh, POLL_MS)}
>
  <header class="header" data-pan-ignore {@attach controls?.dragHandle ?? (() => undefined)}>
    {#if onBack}
      <IconButton icon={ArrowLeft} label="Back to the board" size="sm" onclick={onBack} />
    {:else}
      <button
        type="button"
        class="handle"
        aria-label="Move window (drag, or use the arrow keys)"
        onkeydown={onHandleKeydown}
      >
        <Icon icon={GitPullRequest} size={16} />
      </button>
    {/if}
    <a
      class="repo"
      href={githubRepoUrl(repo)}
      target="_blank"
      rel="noopener noreferrer"
      data-window-title
    >
      {repo}
      <Icon icon={ExternalLink} size={12} />
    </a>
    <span class="actions" data-drag-ignore>
      <span class:spinning={view.loading}>
        <IconButton icon={RefreshCw} label="Refresh" size="sm" onclick={onRefresh} />
      </span>
      <MaximizeButton maximize={controls?.maximize ?? null} />
      <IconButton icon={X} label="Close window" size="sm" onclick={onClose} />
    </span>
  </header>

  {#if problem !== null}
    <p class="problem" role="alert">{problem}</p>
  {/if}

  <div class="body" data-scroll-region data-pan-ignore data-drag-ignore>
    {#if items.length === 0}
      <p class="empty">No issues or pull requests yet. Type their numbers below.</p>
    {:else}
      <ul class="list">
        {#each items as number (number)}
          <GithubItemRow
            {number}
            info={infoByNumber.get(number) ?? null}
            onRemove={() => {
              onItemsChange(items.filter((n) => n !== number));
            }}
          />
        {/each}
      </ul>
    {/if}
  </div>

  <form class="add" data-drag-ignore onsubmit={add}>
    <input
      class="input"
      type="text"
      inputmode="numeric"
      autocomplete="off"
      placeholder="Add numbers, e.g. 12, 15"
      aria-label="Issue and pull request numbers to add"
      bind:value={typed}
    />
    <button type="submit" class="submit" disabled={typed.trim() === ''}>Add</button>
  </form>
</section>

<style>
  .github {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-window);
    background: var(--color-surface);
    color: var(--color-ink);
    box-shadow: var(--shadow-window, var(--shadow-note));
    overflow: hidden;
  }

  .github.active {
    box-shadow: 0 0 0 1.5px var(--color-border-strong);
  }

  .header {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    height: var(--window-header-height);
    padding: 0 var(--space-1) 0 var(--space-2);
    border-bottom: 1px solid var(--color-border);
    cursor: grab;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }

  .dragging .header {
    cursor: grabbing;
  }

  .handle {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: var(--color-surface-hover);
    color: inherit;
    cursor: inherit;
  }

  .repo {
    display: inline-flex;
    flex: 1;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    overflow: hidden;
    padding: 0 var(--space-1);
    color: inherit;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-decoration: none;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .repo:hover {
    text-decoration: underline;
  }

  .actions {
    display: inline-flex;
    flex: none;
  }

  .spinning {
    display: inline-flex;
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .spinning {
      animation: none;
      opacity: 0.5;
    }
  }

  .problem {
    flex: none;
    margin: 0;
    padding: var(--space-2) var(--space-3);
    background: var(--color-danger-soft);
    color: var(--color-danger);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }

  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    touch-action: pan-y;
    overscroll-behavior: contain;
  }

  .list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .empty {
    margin: 0;
    padding: var(--space-4);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .add {
    display: flex;
    gap: var(--space-2);
    flex: none;
    padding: var(--space-2) var(--space-3);
    padding-bottom: calc(var(--space-2) + var(--keyboard-safe-bottom, 0px));
    border-top: 1px solid var(--color-border);
  }

  .input {
    flex: 1;
    min-width: 0;
    height: 32px;
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--text-sm);
  }

  .submit {
    flex: none;
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-sm);
    background: var(--color-accent);
    color: var(--color-ink-inverse);
    font: inherit;
    font-size: var(--text-sm);
  }

  .submit:disabled {
    opacity: 0.4;
  }
</style>
