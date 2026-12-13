<script lang="ts">
  import { getLayoutStore } from '../lib/state/context.ts';
  import DeskShellPage from './DeskShellPage.svelte';
  import PhoneShellPage from './PhoneShellPage.svelte';

  const layout = getLayoutStore();
</script>

<!-- Large screens: side nav, board and task views side by side. Small screens: one at a time. -->
{#if layout.compact}
  <PhoneShellPage />
{:else}
  <DeskShellPage />
{/if}
