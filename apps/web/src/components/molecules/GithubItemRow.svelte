<script lang="ts">
  import CircleDot from '@lucide/svelte/icons/circle-dot';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import GitMerge from '@lucide/svelte/icons/git-merge';
  import GitPullRequest from '@lucide/svelte/icons/git-pull-request';
  import GitPullRequestDraft from '@lucide/svelte/icons/git-pull-request-draft';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import type { GithubItemInfo } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import {
    CHECK_TEXT,
    CI_TEXT,
    REVIEW_STATE_TEXT,
    REVIEW_TEXT,
    ROW_TAB_LABELS,
    rowTabs,
    sizeText,
    stateLabel,
    summaryGist,
    detailTimeline,
    type RowTab,
  } from '../../lib/core/github.ts';
  import { formatElapsed } from '../../lib/core/usage.ts';
  import type { GithubDetailView, GithubSummaryState } from '../../lib/state/githubStore.svelte.ts';
  import Icon from '../atoms/Icon.svelte';

  interface Props {
    number: number;
    /** Null until the first answer arrives. */
    info: GithubItemInfo | null;
    expanded: boolean;
    /** The row's comments, reviews and checks; null while the row is shut. */
    detail: GithubDetailView | null;
    /** Asks for `detail`; `updatedAt` is the row's from the list. */
    onDetailLoad: (updatedAt: string | null) => void;
    /** The item's AI summary, stored or being written. */
    summary: GithubSummaryState;
    /** The window's own note on this item (`itemNotes`); empty when there is none. */
    note?: string | undefined;
    /** Writes one when there is none or it is out of date; `refresh` always. */
    onSummarize: (refresh: boolean) => void;
    onToggle: () => void;
    onRemove: () => void;
    /** A pull request's Files tab. */
    files?: Snippet | undefined;
  }

  let {
    number,
    info,
    expanded,
    detail,
    onDetailLoad,
    summary,
    note = '',
    onSummarize,
    onToggle,
    onRemove,
    files,
  }: Props = $props();

  let picked = $state<RowTab>('summary');
  const tabs = $derived(rowTabs(files ? (info?.type ?? null) : null));
  const tab = $derived(tabs.includes(picked) ? picked : 'summary');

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

  const loaded = $derived(detail?.response?.ok ? detail.response.detail : null);
  const detailProblem = $derived(
    detail?.response?.ok === false ? detail.response.message : (detail?.networkError ?? null),
  );
  /** The list holds the start of the body; the detail holds all of it. */
  const summaryBody = $derived(loaded?.body ?? known?.body ?? '');
  const timeline = $derived(loaded ? detailTimeline(loaded) : []);
  const earlier = $derived(loaded ? loaded.commentCount - loaded.comments.length : 0);
  const updatedAt = $derived(known?.updatedAt ?? null);
  const isKnown = $derived(known !== null);
  const hasDetail = $derived(detail?.response != null);

  // The first visit to Comments loads the detail; from then on the open row keeps it current.
  $effect(() => {
    if (expanded && isKnown && (tab === 'comments' || hasDetail)) onDetailLoad(updatedAt);
  });

  const ago = (at: string): string => formatElapsed(Date.now() - Date.parse(at));

  /**
   * Shut rows show the item's note, else a stored summary's first sentence, as a second line;
   * the Summary tab shows both in full.
   */
  const gist = $derived.by(() => {
    if (expanded) return null;
    const text = note.replace(/\s+/g, ' ').trim();
    if (text !== '') return text;
    return summary.summary ? summaryGist(summary.summary.text) : null;
  });
</script>

<div class="row" data-tone={chip?.tone ?? 'none'}>
  <button
    type="button"
    class="line"
    class:with-gist={gist !== null}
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
    {#if gist !== null}
      <span class="gist">{gist}</span>
    {/if}
  </button>

  {#if expanded}
    <div class="panel" id={panelId}>
      {#if tabs.length > 1}
        <div class="tabs" role="tablist">
          {#each tabs as id (id)}
            <button
              type="button"
              role="tab"
              class="tab"
              aria-selected={tab === id}
              onclick={() => {
                picked = id;
              }}
            >
              {ROW_TAB_LABELS[id]}
            </button>
          {/each}
        </div>
      {/if}

      {#if tab === 'summary'}
        <div class="summary">
          {#if note.trim() !== ''}
            <p class="item-note">{note}</p>
          {/if}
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
            <div class="ai" aria-live="polite">
              {#if summary.summary}
                <p class="ai-text">{summary.summary.text}</p>
              {/if}
              <div class="ai-meta">
                {#if summary.writing}
                  <span class="ai-status">
                    <span class="pulsing"><Icon icon={Sparkles} size={12} /></span>
                    Summarizing…
                  </span>
                {:else if summary.summary}
                  <Icon icon={Sparkles} size={12} />
                  <time datetime={summary.summary.createdAt} title={summary.summary.createdAt}>
                    Summarized {ago(summary.summary.createdAt)}
                  </time>
                  {#if summary.summary.stale}
                    <span class="stale">Out of date</span> ·
                    <button
                      type="button"
                      class="link"
                      onclick={() => {
                        onSummarize(true);
                      }}
                    >
                      Refresh
                    </button>
                  {/if}
                {:else}
                  <button
                    type="button"
                    class="action"
                    title="Generate summary"
                    onclick={() => {
                      onSummarize(false);
                    }}
                  >
                    <Icon icon={Sparkles} size={12} /> Summarize
                  </button>
                {/if}
              </div>
              {#if summary.error !== null && !summary.writing}
                <p class="problem" role="alert">{summary.error}</p>
              {/if}
            </div>
            {#if summaryBody.trim() !== ''}
              <p class="body">{summaryBody}</p>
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
      {:else if tab === 'comments'}
        <div class="comments">
          {#if detailProblem !== null}
            <p class="problem" role="alert">
              {detailProblem}
              <button
                type="button"
                class="action"
                onclick={() => {
                  onDetailLoad(updatedAt);
                }}
              >
                Try again
              </button>
            </p>
          {/if}
          {#if loaded}
            {#if loaded.checks.length > 0}
              <ul class="checks" aria-label="Checks">
                {#each loaded.checks as check, i (i)}
                  <li class="check">
                    <span
                      class="dot check-dot"
                      data-check={check.state}
                      role="img"
                      aria-label={CHECK_TEXT[check.state]}
                      title={CHECK_TEXT[check.state]}
                    ></span>
                    {#if check.url}
                      <a
                        class="check-name"
                        href={check.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {check.name}
                      </a>
                    {:else}
                      <span class="check-name">{check.name}</span>
                    {/if}
                  </li>
                {/each}
              </ul>
            {/if}
            {#if earlier > 0 && known}
              <a class="earlier" href={known.url} target="_blank" rel="noopener noreferrer">
                {earlier} earlier {earlier === 1 ? 'comment' : 'comments'} on GitHub
              </a>
            {/if}
            {#if timeline.length === 0}
              <p class="quiet">No comments yet.</p>
            {:else}
              <ol class="timeline">
                {#each timeline as entry, i (i)}
                  <li class="entry">
                    <div class="entry-head">
                      <span class="entry-author">{entry.author ?? 'ghost'}</span>
                      {#if entry.review}
                        <span class="chip review" data-review={entry.review}>
                          {REVIEW_STATE_TEXT[entry.review]}
                        </span>
                      {/if}
                      <time class="entry-time" datetime={entry.at} title={entry.at}>
                        {ago(entry.at)}
                      </time>
                    </div>
                    {#if entry.body.trim() !== ''}
                      <p class="body">{entry.body}</p>
                    {/if}
                  </li>
                {/each}
              </ol>
            {/if}
          {:else if detailProblem === null}
            <p class="quiet">Loading comments…</p>
          {/if}
        </div>
      {:else}
        {@render files?.()}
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

  /* With the summary's first line under the title: `ROW_GIST_PX` in the window. */
  .line.with-gist {
    flex-wrap: wrap;
    align-content: center;
    row-gap: 2px;
    height: 59px;
  }

  .with-gist .title {
    flex-basis: 0;
  }

  .gist {
    flex-basis: 100%;
    min-width: 0;
    padding-left: calc(16px + var(--space-2));
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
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

  .item-note {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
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

  .ai {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-surface-active);
  }

  .ai-text {
    margin: 0;
    font-size: var(--text-sm);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .ai-meta,
  .ai-status {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .stale {
    color: var(--color-warning);
  }

  .link {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-accent);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }

  .pulsing {
    display: inline-flex;
    animation: pulse 1.2s ease-in-out infinite;
  }

  @keyframes pulse {
    50% {
      opacity: 0.3;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .pulsing {
      animation: none;
    }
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

  .comments {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .problem {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    margin: 0;
    color: var(--color-danger);
    font-size: var(--text-xs);
  }

  .quiet {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .checks {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: var(--text-xs);
  }

  .check {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .check-dot {
    flex: none;
    background: var(--color-ink-muted);
  }

  .check-dot[data-check='passing'] {
    background: var(--color-success);
  }

  .check-dot[data-check='failing'] {
    background: var(--color-danger);
  }

  .check-dot[data-check='pending'] {
    background: var(--color-warning);
  }

  .check-name {
    min-width: 0;
    overflow: hidden;
    color: var(--color-ink);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .earlier {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .timeline {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .entry {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .entry-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-xs);
  }

  .entry-author {
    font-weight: var(--weight-medium);
  }

  .entry-time {
    color: var(--color-ink-muted);
  }

  .review[data-review='approved'] {
    background: var(--color-success-soft);
    color: var(--color-success);
  }

  .review[data-review='changes_requested'] {
    background: var(--color-danger-soft);
    color: var(--color-danger);
  }
</style>
