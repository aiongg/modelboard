<script lang="ts">
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import type { DiffPane } from '../../lib/core/fileViewer.ts';
  import DiffCodeView from '../atoms/DiffCodeView.svelte';
  import type { DiffSelection } from '../atoms/diffMirror.ts';
  import Icon from '../atoms/Icon.svelte';
  import Spinner from '../atoms/Spinner.svelte';

  interface Props {
    view: DiffPane;
    /** Where a file too large to show here can be seen instead. */
    tooLargeHref?: string | undefined;
    /** Whole lines the reader selected; null: none. */
    onSelect?: ((selection: DiffSelection | null) => void) | undefined;
  }

  let { view, tooLargeHref, onSelect }: Props = $props();
</script>

{#if view.kind === 'diff'}
  <div class="code">
    <DiffCodeView
      original={view.original}
      modified={view.modified}
      language={view.language}
      {onSelect}
    />
  </div>
{:else if view.kind === 'binary'}
  <p class="notice">Binary file, no text diff</p>
{:else if view.kind === 'tooLarge'}
  <p class="notice">
    This file is too large to show its diff
    {#if tooLargeHref}
      <a href={tooLargeHref} target="_blank" rel="noopener noreferrer">
        Open on GitHub <Icon icon={ExternalLink} size={12} />
      </a>
    {/if}
  </p>
{:else if view.kind === 'failed'}
  <p class="notice">{view.message}</p>
{:else}
  <span class="notice"><Spinner /></span>
{/if}

<style>
  .code {
    flex: 1;
    min-height: 0;
    height: 100%;
  }

  .notice {
    display: grid;
    flex: 1;
    gap: var(--space-2);
    place-items: center;
    place-content: center;
    margin: 0;
    padding: var(--space-4);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    text-align: center;
  }

  a {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    color: var(--color-accent);
  }
</style>
