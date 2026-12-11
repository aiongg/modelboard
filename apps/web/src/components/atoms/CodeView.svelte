<script lang="ts">
  import type { FileLanguage, FileSelection } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import { pickLine, sameSelection } from '../../lib/core/fileSelection.ts';
  import type { CodeMeasure } from '../../lib/core/fitWidth.ts';
  import type { CodeViewer } from './codeMirror.ts';
  import Spinner from './Spinner.svelte';

  interface Props {
    text: string;
    /** Highlighting; null shows plain text. */
    language: FileLanguage | null;
    /** 1-based line to highlight and scroll to. */
    line?: number | null;
    /** The lines picked for an agent; highlighted. */
    selection?: FileSelection | null;
    /** The user picked lines (null: none). Text selections arrive after a short pause. */
    onSelect?: (selection: FileSelection | null) => void;
    /** Text to mark wherever it appears, as typed; `''` for none. */
    query?: string;
    caseSensitive?: boolean;
    /** The editor has loaded, so `measure` can answer. */
    onReady?: () => void;
  }

  const SELECT_DEBOUNCE_MS = 400;

  let {
    text,
    language,
    line = null,
    selection = null,
    onSelect,
    query = '',
    caseSensitive = false,
    onReady,
  }: Props = $props();

  let pending: ReturnType<typeof setTimeout> | undefined;

  const report = (next: FileSelection | null) => {
    if (!sameSelection(next, selection)) onSelect?.(next);
  };

  let viewer = $state<CodeViewer | null>(null);

  // The editor loads on first use, so it stays out of the main bundle.
  const attach = (node: HTMLElement) => {
    let gone = false;
    let created: CodeViewer | null = null;
    void import('./codeMirror.ts').then(({ createCodeViewer }) => {
      if (gone) return;
      created = untrack(() =>
        createCodeViewer(node, text, {
          onSelect: (next) => {
            clearTimeout(pending);
            pending = setTimeout(() => {
              report(next);
            }, SELECT_DEBOUNCE_MS);
          },
          onPickLine: (picked, extend) => {
            clearTimeout(pending);
            report(pickLine(extend || selection ? selection : null, picked));
            created?.collapseSelection();
          },
        }),
      );
      viewer = created;
      onReady?.();
    });
    return () => {
      gone = true;
      clearTimeout(pending);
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

  $effect(() => {
    viewer?.showSelection(selection);
  });

  $effect(() => {
    viewer?.showMatches(query, caseSensitive);
  });

  /** Clears the picked lines and the text selection. */
  export function clearSelection(): void {
    clearTimeout(pending);
    viewer?.collapseSelection();
    onSelect?.(null);
  }

  /** The editor's character width, gutter and padding; null before it has loaded. */
  export function measure(): CodeMeasure | null {
    return viewer?.measure() ?? null;
  }

  /** Scrolls to the 1-based line and highlights it again, e.g. when it is picked twice. */
  export function revealLine(target: number): void {
    viewer?.showLine(target);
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
