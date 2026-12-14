import type { RequestHandler } from 'express';

/*
 * A mockup card's HTML can't go in a `srcdoc` frame: that frame inherits the app's CSP, which
 * blocks inline scripts, so script-built mockups render blank. This page has its own policy:
 * inline scripts and styles run, nothing loads from the network, and `sandbox` gives it an
 * opaque origin even when opened directly. The card posts its HTML here once the page is ready.
 */
const MOCKUP_FRAME_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "frame-ancestors 'self'",
  'sandbox allow-scripts',
].join('; ');

const MOCKUP_FRAME_HTML = `<!doctype html>
<meta charset="utf-8">
<script>
  addEventListener('message', (e) => {
    if (e.source !== parent || typeof e.data?.mockupHtml !== 'string') return;
    document.open();
    document.write(e.data.mockupHtml);
    document.close();
  });
  parent.postMessage({ mockupFrameReady: true }, '*');
</script>
`;

/** Public: the page holds no data until its parent posts the card's HTML into it. */
export const mockupFrameHandler: RequestHandler = (_req, res) => {
  res.set('Content-Security-Policy', MOCKUP_FRAME_CSP);
  res.set('Cache-Control', 'no-cache');
  res.type('html').send(MOCKUP_FRAME_HTML);
};
