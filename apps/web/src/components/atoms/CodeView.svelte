<script lang="ts">
  import type { FileLanguage } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import type { CodeViewer } from './codeMirror.ts';
  import Spinner from './Spinner.svelte';

  interface Props {
    text: string;
    /** Highlighting; null shows plain text. */
    language: FileLanguage | null;
    /** 1-based line to highlight and scroll to. */
    line?: number | null;
  }

  let { text, language, line = null }: Props = $props();

  let viewer = $state<CodeViewer | null>(null);

  // The editor loads on first use, so it stays out of the main bundle.
  const attach = (node: HTMLElement) => {
    let gone = false;
    let created: CodeViewer | null = null;
    void import('./codeMirror.ts').then(({ createCodeViewer }) => {
      if (gone) return;
      created = untrack(() => createCodeViewer(node, text));
      viewer = created;
    });
    return () => {
      gone = true;
      created?.destroy();
      viewer = null;
    };
  };

  $effect(() => {
    viewer?.setText(text);
  });

  $effect(() => {
    viewer?.setLanguage(language);
  });

  $effect(() => {
    viewer?.showLine(line);
  });

  /** Opens the search bar (for touch screens, which have no Ctrl+F). */
  export function openSearch(): void {
    viewer?.openSearch();
  }
</script>

<div class="code" data-pan-ignore data-drag-ignore>
  <div class="host" {@attach attach}></div>
  {#if !viewer}
    <span class="loading"><Spinner /></span>
  {/if}
</div>

<style>
  .code {
    position: relative;
    height: 100%;
    min-height: 0;
    background: var(--color-surface);
  }

  .host {
    height: 100%;
  }

  .loading {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: var(--color-ink-muted);
  }
</style>
