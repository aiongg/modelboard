<script lang="ts">
  import type { Effort } from '@modelboard/shared';
  import Chip from '../atoms/Chip.svelte';

  interface Props {
    /** Display name of the model. */
    model: string;
    effort: Effort;
  }

  let { model, effort }: Props = $props();
</script>

<Chip title="Model · effort">{model} · {effort}</Chip>
