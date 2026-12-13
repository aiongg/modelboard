<script lang="ts">
  import { getLayoutStore } from '../lib/state/context.ts';
  import DeskShellPage from './DeskShellPage.svelte';
  import LegacyShellPage from './LegacyShellPage.svelte';

  const layout = getLayoutStore();
</script>

<!-- Large screens: board, side nav and task views. Small screens keep the per-project layout. -->
{#if layout.compact}
  <LegacyShellPage />
{:else}
  <DeskShellPage />
{/if}
