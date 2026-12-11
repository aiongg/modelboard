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
