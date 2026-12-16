<script lang="ts">
  import Split from '@lucide/svelte/icons/split';
  import type { LucideProps } from '@lucide/svelte';

  let props: LucideProps = $props();
</script>

<!-- Lucide's split points up; the fork arrows point down. -->
<Split {...props} style="rotate: 180deg" />
