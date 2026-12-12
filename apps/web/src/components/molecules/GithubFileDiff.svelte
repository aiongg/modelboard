<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import type { GithubPullRequestInfo } from '@modelboard/shared';
  import { diffPane } from '../../lib/core/fileViewer.ts';
  import type { GithubDiffAccess } from '../../lib/state/githubStore.svelte.ts';
  import IconButton from '../atoms/IconButton.svelte';
  import DiffFileBody from './DiffFileBody.svelte';

  interface Props {
    pr: GithubPullRequestInfo;
    access: GithubDiffAccess;
    /** The changed file, relative to the workspace folder. */
    path: string;
    /** Back to the list of changed files. */
    onBack: () => void;
  }

  let { pr, access, path, onBack }: Props = $props();

  const view = $derived(access.file(pr.number, path));
  const listed = $derived.by(() => {
    const diff = access.diff(pr.number).response;
    return diff?.ok ? (diff.files.find((f) => f.path === path) ?? null) : null;
  });
  const counts = $derived(
    listed === null || listed.binary
      ? null
      : `+${String(listed.additions ?? '?')} −${String(listed.deletions ?? '?')}`,
  );

  // Loads when opened, and again once the PR's head moves.
  $effect(() => {
    access.loadFile(pr.number, path, pr.baseRefName, pr.headSha);
  });
</script>

<div class="file-diff" data-pan-ignore data-drag-ignore>
  <div class="bar">
    <IconButton icon={ArrowLeft} label="Back to the changed files" size="sm" onclick={onBack} />
    <span class="path" title={path}>{path}</span>
    {#if counts}<span class="counts">{counts}</span>{/if}
  </div>
  <div class="body">
    <DiffFileBody view={diffPane(view.response, view.networkError)} tooLargeHref="{pr.url}/files" />
  </div>
</div>

<style>
  .file-diff {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    height: 100%;
    background: var(--color-surface);
  }

  .bar {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex: none;
    padding: var(--space-1) var(--space-2) var(--space-1) var(--space-1);
    border-bottom: 1px solid var(--color-border);
    font-size: var(--text-xs);
  }

  .path {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    direction: rtl;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .counts {
    flex: none;
    color: var(--color-ink-muted);
    font-family: var(--font-mono);
  }

  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
</style>
