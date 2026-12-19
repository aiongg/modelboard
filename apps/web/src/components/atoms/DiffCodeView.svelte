<script lang="ts">
  import type { FileLanguage } from '@modelboard/shared';
  import Spinner from './Spinner.svelte';
  import type { DiffSelection } from './diffMirror.ts';

  interface Props {
    original: string;
    modified: string;
    /** Highlighting; null shows plain text. */
    language: FileLanguage | null;
    /** Whole lines the reader selected (after a pause); null: none. */
    onSelect?: ((selection: DiffSelection | null) => void) | undefined;
  }

  let { original, modified, language, onSelect }: Props = $props();

  let host = $state<HTMLElement>();
  let ready = $state(false);

  // The editor loads on first use, so it stays out of the main bundle. New texts rebuild it.
  $effect(() => {
    const node = host;
    const before = original;
    const after = modified;
    const lang = language;
    if (!node) return;
    let gone = false;
    let destroy: (() => void) | null = null;
    void import('./diffMirror.ts').then(({ createDiffViewer }) => {
      if (gone) return;
      const viewer = createDiffViewer(node, before, after, lang, (selection) => {
        onSelect?.(selection);
      });
      destroy = () => {
        viewer.destroy();
      };
      ready = true;
    });
    return () => {
      gone = true;
      onSelect?.(null);
      destroy?.();
    };
  });
</script>

<div class="code" data-pan-ignore data-drag-ignore>
  <div class="host" bind:this={host}></div>
  {#if !ready}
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
