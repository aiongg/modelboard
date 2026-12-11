import { fileMedia } from '@modelboard/shared';
import type { FileContentKind } from '@modelboard/shared';

/** How much of a file's start decides whether it is binary, as git does. */
export const BINARY_SNIFF_BYTES = 8000;

/** True when the start of the file holds a NUL byte. */
export const looksBinary = (head: Uint8Array): boolean =>
  head.subarray(0, BINARY_SNIFF_BYTES).includes(0);

/** What a file holds: images and PDFs by name, then binary or text by its first bytes. */
export const contentKind = (path: string, head: Uint8Array): FileContentKind =>
  fileMedia(path)?.kind ?? (looksBinary(head) ? 'binary' : 'text');

export interface TextHead {
  text: string;
  /** Only the start of the file is in `text`. */
  truncated: boolean;
}

const NEWLINE = 0x0a;

/**
 * `bytes` (the start of a file of `size` bytes) as text, cut at the last whole line within
 * `maxBytes` and after at most `maxLines` lines. A single line longer than `maxBytes` is cut
 * where the bytes end.
 */
export const textHead = (
  bytes: Uint8Array,
  size: number,
  maxBytes: number,
  maxLines = Infinity,
): TextHead => {
  let end = Math.min(bytes.length, maxBytes);
  let truncated = size > end;
  let lines = 0;
  for (let i = 0; i < end; i++) {
    if (bytes[i] === NEWLINE && ++lines === maxLines && i + 1 < size) {
      end = i + 1;
      truncated = true;
      break;
    }
  }
  if (truncated && end === Math.min(bytes.length, maxBytes)) {
    const lastNewline = bytes.subarray(0, end).lastIndexOf(NEWLINE);
    if (lastNewline >= 0) end = lastNewline + 1;
  }
  return { text: new TextDecoder().decode(bytes.subarray(0, end)), truncated };
};

/** Image formats a model reads; other images reach it only as their path. */
export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

/** Bytes `imageMediaType` needs to tell the formats apart. */
export const IMAGE_SNIFF_BYTES = 12;

const startsWith = (bytes: Uint8Array, prefix: readonly number[], at = 0): boolean =>
  prefix.every((byte, i) => bytes[at + i] === byte);

const ascii = (text: string): number[] =>
  Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));

/**
 * The format of an image from its first bytes, whatever its name says: the model rejects an
 * image whose declared type doesn't match its content. Null for anything else.
 */
export const imageMediaType = (head: Uint8Array): ImageMediaType | null => {
  if (startsWith(head, [0x89, ...ascii('PNG\r\n\x1a\n')])) return 'image/png';
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(head, ascii('GIF87a')) || startsWith(head, ascii('GIF89a'))) return 'image/gif';
  if (startsWith(head, ascii('RIFF')) && startsWith(head, ascii('WEBP'), 8)) return 'image/webp';
  return null;
};
