<script lang="ts">
  import { quoteSourceAttr } from '../../lib/actions/quoteSelection.ts';
  import type { FileRef } from '../../lib/core/fileRefs.ts';
  import type { QuoteSource } from '../../lib/core/quotes.ts';
  import Markdown from '../atoms/Markdown.svelte';

  interface Props {
    text: string;
    /** Still arriving: shows a caret after the text. */
    streaming?: boolean;
    linkFile?: ((text: string) => FileRef | null) | undefined;
    onOpenFile?: ((ref: FileRef) => void) | undefined;
    /** What a quote of this text names; null: not quotable. */
    quoteSource?: QuoteSource | null;
  }

  let { text, streaming = false, linkFile, onOpenFile, quoteSource = null }: Props = $props();
</script>

<div
  class="assistant"
  class:streaming
  data-quote-source={quoteSource ? quoteSourceAttr(quoteSource) : undefined}
>
  <Markdown source={text} {linkFile} {onOpenFile} />
</div>

<style>
  .assistant {
    padding: 0 var(--space-1);
  }

  .streaming :global(.markdown > :last-child)::after {
    content: '';
    display: inline-block;
    width: 0.5em;
    height: 1em;
    margin-left: 2px;
    vertical-align: text-bottom;
    background: var(--color-accent);
    animation: blink 1s steps(2, start) infinite;
  }

  @keyframes blink {
    to {
      visibility: hidden;
    }
  }
</style>
