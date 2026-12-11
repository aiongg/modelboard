<script lang="ts">
  import type { DiffFilesResponse } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import { changeMarks, NO_MARKS } from '../../lib/core/changeMarks.ts';
  import type { FileSource } from '../types.ts';
  import FileChanges from './FileChanges.svelte';
  import FileSidebar from './FileSidebar.svelte';

  interface Props {
    /** The top bar: the workspace switcher. */
    header: Snippet;
    source: FileSource;
    /** The working tree's git changes; null until fetched. */
    changes: DiffFilesResponse | null;
    /** Opens a file, at a line or not, full screen. */
    onOpenFile: (path: string, line: number | null) => void;
    /** Opens a changed file's diff full screen. */
    onOpenChange: (path: string) => void;
  }

  let { header, source, changes, onOpenFile, onOpenChange }: Props = $props();

  let query = $state('');
  let caseSensitive = $state(false);
  let collapsed = $state(false);

  const changeFiles = $derived(changes?.ok ? changes.files : []);
  const marks = $derived(changes?.ok ? changeMarks(changes.files) : NO_MARKS);
</script>

{#snippet changesSection()}
  {#if changeFiles.length > 0}
    <FileChanges
      files={changeFiles}
      truncated={changes?.ok === true && changes.truncated}
      shown={null}
      {collapsed}
      onToggle={() => (collapsed = !collapsed)}
      onOpen={onOpenChange}
    />
  {/if}
{/snippet}

<div class="screen">
  <header class="header">{@render header()}</header>
  <div class="body">
    <FileSidebar
      {source}
      path=""
      isFolder={true}
      text={null}
      bind:query
      bind:caseSensitive
      onOpen={onOpenFile}
      onLine={() => undefined}
      sections={changesSection}
      {marks}
    />
  </div>
</div>

<style>
  .screen {
    --touch-min: 48px;
    display: flex;
    flex-direction: column;
    height: 100%;
    background: var(--color-surface);
  }

  .header {
    display: flex;
    align-items: stretch;
    flex: none;
    gap: var(--space-1);
    height: calc(var(--topbar-height) + var(--safe-top));
    padding: var(--safe-top) calc(var(--space-2) + var(--safe-right)) 0
      calc(var(--space-2) + var(--safe-left));
    background: var(--color-chrome);
    box-shadow: inset 0 -1px var(--color-border);
  }

  .body {
    flex: 1;
    min-height: 0;
    padding: 0 var(--safe-right) 0 var(--safe-left);
  }
</style>
