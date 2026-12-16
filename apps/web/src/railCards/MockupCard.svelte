<script lang="ts">
  import type { MockupItem } from '@modelboard/shared';

  /** Takes no rail context, so the large view over the chat (`MockupFull`) shows it too. */
  let { card }: { card: MockupItem } = $props();

  let frame: HTMLIFrameElement | undefined = $state();

  // The frame page says when it is ready; it then gets the HTML. Its origin is opaque, so the
  // target origin can only be '*'; the check on `source` keeps other frames' messages out.
  $effect(() => {
    const html = card.data.html;
    const onMessage = (e: MessageEvent) => {
      const target = frame?.contentWindow;
      if (!target || e.source !== target) return;
      if ((e.data as { mockupFrameReady?: unknown } | null)?.mockupFrameReady !== true) return;
      target.postMessage({ mockupHtml: html }, '*');
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
    };
  });
</script>

<!-- Agent-written HTML: scripts may run, but never with this page's origin. A new version of
     the card reloads the frame, which then asks for the HTML again. -->
{#key card.data.html}
  <iframe
    bind:this={frame}
    class="mockup"
    title={card.data.title}
    src="/api/mockup-frame"
    sandbox="allow-scripts"
  ></iframe>
{/key}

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
