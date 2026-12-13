<script lang="ts">
  import type { MockupItem } from '@modelboard/shared';
  import type { RailCardProps } from './types.ts';

  let { card }: RailCardProps<MockupItem> = $props();
</script>

<!-- Agent-written HTML: scripts may run, but never with this page's origin. -->
<iframe class="mockup" title={card.data.title} srcdoc={card.data.html} sandbox="allow-scripts"
></iframe>

<style>
  .mockup {
    flex: 1;
    width: 100%;
    min-height: 0;
    border: 0;
    /* A page's own default: light, as a browser shows a page without styles. */
    color-scheme: light;
    background: Canvas;
  }
</style>
