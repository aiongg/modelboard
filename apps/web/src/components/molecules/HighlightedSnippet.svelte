<script lang="ts">
  import type { TextRun } from '../../lib/core/history.ts';

  interface Props {
    runs: readonly TextRun[];
  }

  let { runs }: Props = $props();
</script>

<!-- Whitespace shows here (pre-wrap), so the markup stays on one line. -->
<!-- prettier-ignore -->
<span class="snippet">{#each runs as run, index (index)}{#if run.hit}<mark>{run.text}</mark>{:else}{run.text}{/if}{/each}</span>

<style>
  .snippet {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  mark {
    border-radius: 2px;
    background: var(--color-warning-soft);
    color: inherit;
    box-shadow: 0 0 0 1px var(--color-warning-soft);
  }
</style>
