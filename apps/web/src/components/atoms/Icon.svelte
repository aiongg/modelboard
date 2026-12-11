<script lang="ts">
  import type { IconComponent } from '../types.ts';

  interface Props {
    icon: IconComponent;
    size?: number;
    /** Paints the inside of the outline too. */
    filled?: boolean;
  }

  let { icon: Glyph, size = 20, filled = false }: Props = $props();
</script>

<Glyph
  {size}
  fill={filled ? 'currentColor' : 'none'}
  strokeWidth={1.75}
  aria-hidden="true"
  focusable="false"
/>
