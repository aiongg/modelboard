<script lang="ts">
  import type { HandoffItem } from '@modelboard/shared';
  import Markdown from '../components/atoms/Markdown.svelte';
  import type { RailCardProps } from './types.ts';

  let { card }: RailCardProps<HandoffItem> = $props();
</script>

<div class="body">
  <Markdown source={card.data.summary} />
  {#if card.data.nextStep}
    <h4 class="label">Next step</h4>
    <Markdown source={card.data.nextStep} />
  {/if}
  {#if card.data.openQuestions.length > 0}
    <h4 class="label">Open questions</h4>
    <ul class="questions">
      {#each card.data.openQuestions as question, index (index)}
        <li>{question}</li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .body {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
    overflow-y: auto;
    font-size: var(--text-chat);
  }

  .label {
    margin: var(--space-2) 0 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .questions {
    margin: 0;
    padding-left: var(--space-4);
  }
</style>
