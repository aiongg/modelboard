import { fileName } from '@modelboard/shared';
import type { BoardItem } from '@modelboard/shared';

const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
]);

/** A path whose extension names a picture a browser shows without conversion. */
export const isImagePath = (path: string): boolean => {
  const name = fileName(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 && IMAGE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
};

/** Where a picture comes from: the project's raw-file URL, or the local file while it uploads. */
export interface ThumbnailSource {
  readonly rawUrl: (path: string) => string;
  /** A blob URL of the file the user just chose; used before the server has it. */
  readonly local?: string | undefined;
}

/**
 * The picture a chip or row shows in place of a name: an image resource, or a file whose path
 * names an image. Undefined for every other item, which keeps its chip.
 */
export const thumbnailUrl = (
  item: BoardItem | undefined,
  source: ThumbnailSource,
): string | undefined => {
  if (item?.kind === 'image') return source.local ?? source.rawUrl(item.data.path);
  if (item?.kind === 'file' && isImagePath(item.data.path)) {
    return source.local ?? source.rawUrl(item.data.path);
  }
  return undefined;
};
