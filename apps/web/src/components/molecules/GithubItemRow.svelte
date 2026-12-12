<script lang="ts">
  import CircleDot from '@lucide/svelte/icons/circle-dot';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import GitMerge from '@lucide/svelte/icons/git-merge';
  import GitPullRequest from '@lucide/svelte/icons/git-pull-request';
  import GitPullRequestDraft from '@lucide/svelte/icons/git-pull-request-draft';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import type { GithubItemInfo } from '@modelboard/shared';
  import {
    CI_TEXT,
    REVIEW_TEXT,
    ROW_TAB_LABELS,
    ROW_TABS,
    sizeText,
    stateLabel,
    type RowTab,
  } from '../../lib/core/github.ts';
  import Icon from '../atoms/Icon.svelte';

  interface Props {
    number: number;
    /** Null until the first answer arrives. */
    info: GithubItemInfo | null;
    expanded: boolean;
    onToggle: () => void;
    onRemove: () => void;
  }

  let { number, info, expanded, onToggle, onRemove }: Props = $props();

  let tab = $state<RowTab>('summary');

  const chip = $derived(info ? stateLabel(info) : null);
  const icon = $derived(
    info?.type !== 'pull_request'
      ? CircleDot
      : info.state === 'merged'
        ? GitMerge
        : info.isDraft
          ? GitPullRequestDraft
          : GitPullRequest,
  );
  const pr = $derived(info?.type === 'pull_request' ? info : null);
  const known = $derived(info !== null && info.type !== 'missing' ? info : null);
  const ciLabel = $derived(pr && pr.ci.state !== 'none' ? CI_TEXT[pr.ci.state] : null);
  const reviewLabel = $derived(pr ? REVIEW_TEXT[pr.reviewDecision] : null);
  const panelId = $derived(`github-row-${String(number)}-panel`);
</script>

<div class="row" data-tone={chip?.tone ?? 'none'}>
  <button
    type="button"
    class="line"
    aria-expanded={expanded}
    aria-controls={expanded ? panelId : undefined}
    onclick={onToggle}
  >
    <span class="kind"><Icon {icon} size={16} /></span>
    <span class="number">#{number}</span>
    {#if info === null}
      <span class="title muted">Loading…</span>
    {:else if info.type === 'missing'}
      <span class="title muted">Not found in this repository</span>
    {:else}
      <span class="title">{info.title}</span>
    {/if}
    {#if pr}
      <span class="lines" title="Lines added and removed">
        <span class="added">+{pr.additions}</span>
        <span class="deleted">&minus;{pr.deletions}</span>
      </span>
    {/if}
    <span class="dots">
      {#if pr && ciLabel}
        <span
          class="dot ci-dot"
          data-ci={pr.ci.state}
          role="img"
          aria-label={ciLabel}
          title={ciLabel}
        ></span>
      {/if}
      {#if pr && reviewLabel}
        <span
          class="dot review-dot"
          data-review={pr.reviewDecision}
          role="img"
          aria-label={reviewLabel}
          title={reviewLabel}
        ></span>
      {/if}
    </span>
  </button>

  {#if expanded}
    <div class="panel" id={panelId}>
      <!-- Tab strip: shows once Comments and Files join Summary in `ROW_TABS`. -->
      {#if ROW_TABS.length > 1}
        <div class="tabs" role="tablist">
          {#each ROW_TABS as id (id)}
            <button
              type="button"
              role="tab"
              class="tab"
              aria-selected={tab === id}
              onclick={() => {
                tab = id;
              }}
            >
              {ROW_TAB_LABELS[id]}
            </button>
          {/each}
        </div>
      {/if}

      {#if tab === 'summary'}
        <div class="summary">
          {#if known}
            <div class="chips">
              {#if chip}<span class="chip state" data-tone={chip.tone}>{chip.text}</span>{/if}
              {#if pr}
                <span class="chip ci" data-ci={pr.ci.state}>{CI_TEXT[pr.ci.state]}</span>
                {#if reviewLabel}<span class="chip">{reviewLabel}</span>{/if}
                {#if pr.mergeable === 'conflicting' && pr.state === 'open'}
                  <span class="chip conflict">Conflicts</span>
                {/if}
                <span class="chip size">{sizeText(pr)}</span>
              {/if}
              {#if known.commentCount > 0}
                <span class="chip" title="{String(known.commentCount)} comments">
                  <Icon icon={MessageSquare} size={12} />{known.commentCount}
                </span>
              {/if}
              {#if known.author}<span class="author">by {known.author}</span>{/if}
            </div>
            {#if known.labels.length > 0}
              <div class="chips">
                {#each known.labels as label (label.name)}
                  <span class="chip label" style:--label="#{label.color}">{label.name}</span>
                {/each}
              </div>
            {/if}
            {#if pr && pr.ci.failing.length > 0}
              <p class="failing">Failing: {pr.ci.failing.join(', ')}</p>
            {/if}
            {#if known.body.trim() !== ''}
              <p class="body">{known.body}</p>
            {/if}
          {/if}
          <div class="actions">
            {#if known}
              <a class="action" href={known.url} target="_blank" rel="noopener noreferrer">
                Open on GitHub <Icon icon={ExternalLink} size={12} />
              </a>
            {/if}
            <button type="button" class="action remove" onclick={onRemove}>
              Remove from list
            </button>
          </div>
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .row {
    --github-merged: color-mix(in srgb, var(--color-accent) 55%, var(--color-danger));
    border-bottom: 1px solid var(--color-border);
  }

  /* One line, tall enough to tap: with the border, `ROW_PX` in the window. */
  .line {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    height: 43px;
    padding: 0 var(--space-3);
    border: 0;
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .line:hover,
  .line[aria-expanded='true'] {
    background: var(--color-surface-hover);
  }

  .kind {
    display: inline-grid;
    flex: none;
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

  .number {
    flex: none;
    color: var(--color-ink-muted);
    font-variant-numeric: tabular-nums;
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .muted {
    color: var(--color-ink-muted);
    font-weight: inherit;
  }

  .lines {
    display: inline-flex;
    flex: none;
    gap: var(--space-1);
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
  }

  .added {
    color: var(--color-success);
  }

  .deleted {
    color: var(--color-danger);
  }

  /* Fixed width, so titles end at the same place on every row. */
  .dots {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    width: 20px;
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: var(--radius-pill);
  }

  .ci-dot[data-ci='passing'] {
    background: var(--color-success);
  }

  .ci-dot[data-ci='failing'] {
    background: var(--color-danger);
  }

  .ci-dot[data-ci='pending'] {
    background: var(--color-warning);
  }

  /* Reviews are rings, so they read apart from the filled checks dot. */
  .review-dot {
    border: 2px solid var(--color-ink-muted);
  }

  .review-dot[data-review='approved'] {
    border-color: var(--color-success);
  }

  .review-dot[data-review='changes_requested'] {
    border-color: var(--color-danger);
  }

  .review-dot[data-review='review_required'] {
    border-color: var(--color-warning);
  }

  .panel {
    padding: var(--space-2) var(--space-3) var(--space-3);
  }

  .tabs {
    display: flex;
    gap: var(--space-1);
    margin-bottom: var(--space-2);
  }

  .tab {
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    font: inherit;
    font-size: var(--text-xs);
  }

  .tab[aria-selected='true'] {
    background: var(--color-surface-active);
    color: var(--color-ink);
  }

  .summary {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    height: 20px;
    padding: 0 var(--space-2);
    border-radius: var(--radius-pill);
    background: var(--color-surface-active);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    white-space: nowrap;
  }

  .state[data-tone='open'],
  .ci[data-ci='passing'] {
    background: var(--color-success-soft);
    color: var(--color-success);
  }

  .state[data-tone='closed'],
  .ci[data-ci='failing'],
  .conflict {
    background: var(--color-danger-soft);
    color: var(--color-danger);
  }

  .state[data-tone='merged'] {
    background: color-mix(in srgb, var(--github-merged) 16%, transparent);
    color: var(--github-merged);
  }

  .ci[data-ci='pending'] {
    background: var(--color-warning-soft);
    color: var(--color-warning);
  }

  .size {
    font-variant-numeric: tabular-nums;
  }

  .label {
    background: color-mix(in srgb, var(--label) 22%, transparent);
    color: var(--color-ink);
  }

  .author {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .failing {
    margin: 0;
    color: var(--color-danger);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }

  .body {
    margin: 0;
    font-size: var(--text-sm);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .action {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-height: 32px;
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-xs);
    text-decoration: none;
    cursor: pointer;
  }

  .action:hover {
    background: var(--color-surface-hover);
  }

  .remove {
    color: var(--color-danger);
  }
</style>
