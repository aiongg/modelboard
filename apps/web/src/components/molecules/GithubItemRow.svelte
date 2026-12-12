<script lang="ts">
  import CircleDot from '@lucide/svelte/icons/circle-dot';
  import GitMerge from '@lucide/svelte/icons/git-merge';
  import GitPullRequest from '@lucide/svelte/icons/git-pull-request';
  import GitPullRequestDraft from '@lucide/svelte/icons/git-pull-request-draft';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import X from '@lucide/svelte/icons/x';
  import type { GithubItemInfo } from '@modelboard/shared';
  import { CI_TEXT, REVIEW_TEXT, sizeText, stateLabel } from '../../lib/core/github.ts';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';

  interface Props {
    number: number;
    /** Null until the first answer arrives. */
    info: GithubItemInfo | null;
    onRemove: () => void;
  }

  let { number, info, onRemove }: Props = $props();

  const state = $derived(info ? stateLabel(info) : null);
  const icon = $derived(
    info?.type !== 'pull_request'
      ? CircleDot
      : info.state === 'merged'
        ? GitMerge
        : info.isDraft
          ? GitPullRequestDraft
          : GitPullRequest,
  );
  const ci = $derived(info?.type === 'pull_request' ? info.ci : null);
  const review = $derived(info?.type === 'pull_request' ? REVIEW_TEXT[info.reviewDecision] : null);
</script>

<li class="row" data-tone={state?.tone ?? 'none'}>
  <span class="kind"><Icon {icon} size={16} /></span>
  <div class="main">
    {#if info === null}
      <span class="title muted">#{number}</span>
    {:else if info.type === 'missing'}
      <span class="title muted">#{number} not found in this repository</span>
    {:else}
      <a class="title" href={info.url} target="_blank" rel="noopener noreferrer">
        <span class="number">#{info.number}</span>
        {info.title}
      </a>
      <div class="meta">
        {#if state}<span class="chip state" data-tone={state.tone}>{state.text}</span>{/if}
        {#if ci}<span class="chip ci" data-ci={ci.state}>{CI_TEXT[ci.state]}</span>{/if}
        {#if review}<span class="chip review">{review}</span>{/if}
        {#if info.type === 'pull_request'}
          <span class="chip size" title="Lines added and removed, files changed">
            {sizeText(info)}
          </span>
        {/if}
        {#if info.commentCount > 0}
          <span class="chip comments" title="{String(info.commentCount)} comments">
            <Icon icon={MessageSquare} size={12} />{info.commentCount}
          </span>
        {/if}
        {#each info.labels as label (label.name)}
          <span class="chip label" style:--label="#{label.color}">{label.name}</span>
        {/each}
      </div>
      {#if ci && ci.failing.length > 0}
        <p class="failing" title={ci.failing.join('\n')}>Failing: {ci.failing.join(', ')}</p>
      {/if}
    {/if}
  </div>
  <span class="remove">
    <IconButton icon={X} label="Remove #{number} from the list" size="sm" onclick={onRemove} />
  </span>
</li>

<style>
  .row {
    --github-merged: color-mix(in srgb, var(--color-accent) 55%, var(--color-danger));
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    border-bottom: 1px solid var(--color-border);
  }

  .kind {
    display: inline-grid;
    flex: none;
    padding-top: 2px;
    color: var(--color-ink-muted);
  }

  .row[data-tone='open'] .kind {
    color: var(--color-success);
  }

  .row[data-tone='closed'] .kind {
    color: var(--color-danger);
  }

  .row[data-tone='merged'] .kind {
    color: var(--github-merged);
  }

  .main {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-1);
    min-width: 0;
  }

  .title {
    overflow-wrap: anywhere;
    color: var(--color-ink);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-decoration: none;
  }

  a.title:hover {
    text-decoration: underline;
  }

  .number {
    color: var(--color-ink-muted);
    font-weight: var(--weight-regular, 400);
  }

  .muted {
    color: var(--color-ink-muted);
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
  }

  .chip {
    display: inline-flex;
    align-items: center;
    height: 20px;
    padding: 0 var(--space-2);
    border-radius: var(--radius-pill);
    background: var(--color-surface-hover);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    white-space: nowrap;
  }

  .state[data-tone='open'] {
    background: var(--color-success-soft);
    color: var(--color-success);
  }

  .state[data-tone='closed'] {
    background: var(--color-danger-soft);
    color: var(--color-danger);
  }

  .state[data-tone='merged'] {
    background: color-mix(in srgb, var(--github-merged) 16%, transparent);
    color: var(--github-merged);
  }

  .ci[data-ci='passing'] {
    background: var(--color-success-soft);
    color: var(--color-success);
  }

  .ci[data-ci='failing'] {
    background: var(--color-danger-soft);
    color: var(--color-danger);
  }

  .ci[data-ci='pending'] {
    background: var(--color-warning-soft);
    color: var(--color-warning);
  }

  .size {
    font-variant-numeric: tabular-nums;
  }

  .comments {
    gap: var(--space-1);
  }

  .label {
    background: color-mix(in srgb, var(--label) 22%, transparent);
    color: var(--color-ink);
  }

  .failing {
    margin: 0;
    color: var(--color-danger);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }

  .remove {
    flex: none;
    opacity: 0.6;
  }
</style>
