<script lang="ts">
  import type { GithubPullRequestInfo } from '@modelboard/shared';
  import type { GithubDiffAccess } from '../../lib/state/githubStore.svelte.ts';
  import DiffFileList from './DiffFileList.svelte';
  import GithubFileDiff from './GithubFileDiff.svelte';

  interface Props {
    pr: GithubPullRequestInfo;
    access: GithubDiffAccess;
    /** The file whose diff is open. */
    openPath: string | null;
    /** `full`: the window shows an opened diff itself, so only the list is here. */
    layout: 'full' | 'stacked' | 'side';
    onOpen: (path: string | null) => void;
  }

  let { pr, access, openPath, layout, onOpen }: Props = $props();

  const view = $derived(access.diff(pr.number));
  const listed = $derived(view.response?.ok ? view.response : null);
  const problem = $derived(view.response?.ok === false ? view.response.message : view.networkError);
  const showDiff = $derived(openPath !== null && layout !== 'full');

  // Loads when the tab opens, and again once the PR's head moves.
  $effect(() => {
    access.loadDiff(pr.number, pr.baseRefName, pr.headSha);
  });

  function retry() {
    // A failed answer is not current, so this asks again.
    access.loadDiff(pr.number, pr.baseRefName, pr.headSha);
  }
</script>

<div class="pr-files" data-layout={showDiff ? layout : 'list'}>
  <div class="list" data-scroll-region>
    {#if problem !== null}
      <p class="problem" role="alert">
        {problem}
        <button type="button" class="action" onclick={retry}>Try again</button>
      </p>
    {/if}
    {#if listed}
      {#if listed.files.length === 0}
        <p class="quiet">No changed files.</p>
      {:else}
        {#if listed.source === 'gh'}
          <p class="quiet">
            This folder is not a clone of the repository, so diffs show the changed lines only.
          </p>
        {/if}
        <DiffFileList files={listed.files} shown={openPath} {onOpen} />
        {#if listed.truncated}
          <p class="quiet">Only the first {listed.files.length} files are listed.</p>
        {/if}
      {/if}
    {:else if problem === null}
      <p class="quiet">Loading files…</p>
    {/if}
  </div>
  {#if showDiff && openPath !== null}
    <div class="diff">
      <GithubFileDiff
        {pr}
        {access}
        path={openPath}
        onBack={() => {
          onOpen(null);
        }}
      />
    </div>
  {/if}
</div>

<style>
  .pr-files {
    --files-diff-height: min(70vh, 520px);
    display: flex;
    flex-direction: column;
    margin: 0 calc(-1 * var(--space-3));
    border-top: 1px solid var(--color-border);
  }

  .pr-files[data-layout='stacked'] .list {
    max-height: 180px;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .pr-files[data-layout='side'] {
    flex-direction: row;
    height: var(--files-diff-height);
  }

  .pr-files[data-layout='side'] .list {
    flex: 0 0 clamp(220px, 35%, 360px);
    overflow-y: auto;
    overscroll-behavior: contain;
    border-right: 1px solid var(--color-border);
  }

  .diff {
    flex: 1;
    min-width: 0;
    min-height: 0;
  }

  .pr-files[data-layout='stacked'] .diff {
    height: var(--files-diff-height);
    border-top: 1px solid var(--color-border);
  }

  .problem,
  .quiet {
    margin: var(--space-2) var(--space-3);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .problem {
    color: var(--color-danger);
  }

  .action {
    margin-left: var(--space-2);
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-xs);
    cursor: pointer;
  }
</style>
