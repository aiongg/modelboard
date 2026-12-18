import type { SwipeStep } from './swipe.ts';

/** One picture the lightbox can show. */
export interface LightboxImage {
  readonly url: string;
  readonly title: string;
}

/** The picture a step leads to among `count`, or null past either end: it does not wrap. */
export const stepIndex = (index: number, count: number, step: SwipeStep): number | null => {
  const next = index + (step === 'next' ? 1 : -1);
  return next >= 0 && next < count ? next : null;
};

/**
 * The lightbox's Download link for a picture URL (`thumbnailUrl`): a project's raw-file URL with
 * `download=1`, so the server sends it as an attachment under its file name, or a blob URL of a
 * file still uploading, saved under its title.
 */
export const downloadLink = (url: string, title: string): { href: string; name: string } => {
  if (url.startsWith('blob:')) return { href: url, name: title };
  return { href: `${url}${url.includes('?') ? '&' : '?'}download=1`, name: '' };
};

/** The pictures among a group of chips, in order: those that carry one. */
export const chipPictures = (
  chips: readonly { readonly image?: string | undefined; readonly title: string }[],
): LightboxImage[] =>
  chips.flatMap(({ image, title }) =>
    image === undefined || image === '' ? [] : [{ url: image, title }],
  );
