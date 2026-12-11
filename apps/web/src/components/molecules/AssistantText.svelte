<script lang="ts">
  import Markdown from '../atoms/Markdown.svelte';

  interface Props {
    text: string;
    /** Still arriving: shows a caret after the text. */
    streaming?: boolean;
  }

  let { text, streaming = false }: Props = $props();
</script>

<div class="assistant" class:streaming>
  <Markdown source={text} />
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
