<script lang="ts">
  import type { HandoffData } from '@modelboard/shared';
  import Markdown from '../atoms/Markdown.svelte';

  /** A handoff, whole, in the order the next session reads it. */
  interface Props {
    data: HandoffData;
  }

  let { data }: Props = $props();
</script>

{#snippet part(label: string, text: string | undefined)}
  {#if text !== undefined && text.trim() !== ''}
    <h4 class="label">{label}</h4>
    <Markdown source={text} />
  {/if}
{/snippet}

<div class="body">
  {@render part('In the middle of', data.inProgress)}
  {@render part('What you asked for that still holds', data.ownerInstructions)}
  {@render part('Decisions', data.decisions)}
  {@render part('Summary', data.summary)}
  {@render part('Read first', data.mustRead)}
  {@render part('Warnings', data.warnings)}
  {@render part('Next step', data.nextStep)}
  {#if data.openQuestions.length > 0}
    <h4 class="label">Open questions</h4>
    <ul class="questions">
      {#each data.openQuestions as question, index (index)}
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
