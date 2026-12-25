<script lang="ts">
  import type { HandoffItem } from '@modelboard/shared';
  import HandoffBody from '../components/molecules/HandoffBody.svelte';
  import type { RailCardProps } from './types.ts';

  let { card }: RailCardProps<HandoffItem> = $props();
</script>

<div class="card">
  <HandoffBody data={card.data} />
</div>

<style>
  .card {
    padding: var(--space-3) var(--space-4);
    overflow-y: auto;
  }
</style>
