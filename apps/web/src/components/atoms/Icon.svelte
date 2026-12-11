<script lang="ts">
  import type { IconComponent } from '../types.ts';

  interface Props {
    icon: IconComponent;
    size?: number;
  }

  let { icon: Glyph, size = 20 }: Props = $props();
</script>

<Glyph {size} strokeWidth={1.75} aria-hidden="true" focusable="false" />
