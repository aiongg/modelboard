<script lang="ts">
  import { FILE_SIDEBAR_DEFAULT, type FileSelection, type FileSidebar } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import type { Quote } from '../../lib/core/quotes.ts';
  import Markdown from '../atoms/Markdown.svelte';
  import type { ProjectFilesActions, ProjectFilesData } from '../types.ts';
  import FileViewer from './FileViewer.svelte';

  /**
   * Lines of a project file in the context rail: the agent's note about them, then the file
   * with the lines marked and scrolled to. The viewer can move on to other files; that stays
   * in this view.
   */
  interface Props {
    files: ProjectFilesData;
    actions: ProjectFilesActions;
    rootName: string;
    path: string;
    /** The lines pointed at; null for the whole file. */
    range: FileSelection | null;
    note?: string | undefined;
    /** Quotes picked lines into the task's chat; absent: no Quote button. */
    onQuote?: ((quote: Quote) => void) | undefined;
  }

  let { files, actions, rootName, path, range, note, onQuote }: Props = $props();

  let shownPath = $state(untrack(() => path));
  let line = $state<number | null>(untrack(() => range?.from ?? null));
  let selection = $state<FileSelection | null>(untrack(() => range));
  let sidebar = $state<FileSidebar>({ ...FILE_SIDEBAR_DEFAULT, open: false });
</script>

<div class="rail-file">
  {#if note}
    <div class="note"><Markdown source={note} /></div>
  {/if}
  <div class="viewer">
    <FileViewer
      {files}
      {actions}
      path={shownPath}
      {line}
      {selection}
      onSelect={(next: FileSelection | null) => {
        selection = next;
      }}
      {rootName}
      onNavigate={(next: string, at: number | null) => {
        if (next !== shownPath) selection = null;
        shownPath = next;
        line = at;
      }}
      {sidebar}
      onSidebar={(next: FileSidebar) => {
        sidebar = next;
      }}
      shortcuts={false}
      {onQuote}
    />
  </div>
</div>

<style>
  .rail-file {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }

  .note {
    flex: none;
    max-height: 30%;
    padding: var(--space-2) var(--space-4);
    overflow-y: auto;
    border-bottom: 1px solid var(--color-border);
    background: var(--color-accent-soft);
    font-size: var(--text-chat);
  }

  .viewer {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
</style>
