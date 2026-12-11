import { z } from 'zod';
import { WorkspaceFilePath } from './fs.ts';

/** A file the user gave an agent, named by the client so the upload is safe to retry. */
export const UploadId = z.uuid().brand<'UploadId'>();
export type UploadId = z.infer<typeof UploadId>;

export const newUploadId = (): UploadId => crypto.randomUUID() as UploadId;

export const UPLOAD_MAX_BYTES = 25 * 1024 * 1024;

/** Folder of a workspace that holds uploads; its own `.gitignore` keeps git out of it. */
export const UPLOADS_DIR = '.modelboard/uploads';

/** Most file systems allow 255 bytes per name; this leaves room for temporary suffixes. */
const NAME_MAX_BYTES = 200;
const FALLBACK_NAME = 'file';

const utf8Length = (text: string): number => new TextEncoder().encode(text).length;

/**
 * `name` as one safe path segment: no folders, control or reserved characters, leading dots or
 * trailing dots and spaces, at most `NAME_MAX_BYTES` long with its extension kept.
 */
export const uploadFileName = (name: string): string => {
  const base = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
  // eslint-disable-next-line no-control-regex
  const cleaned = base.normalize('NFC').replace(/[\u0000-\u001f\u007f:*?"<>|]/g, '_');
  const trimmed = cleaned.replace(/^[\s.]+/, '').replace(/[\s.]+$/, '');
  if (trimmed === '') return FALLBACK_NAME;
  const dot = trimmed.lastIndexOf('.');
  const ext = dot > 0 && trimmed.length - dot <= 16 ? trimmed.slice(dot) : '';
  let stem = trimmed.slice(0, trimmed.length - ext.length);
  while (stem !== '' && utf8Length(stem + ext) > NAME_MAX_BYTES) {
    // Never half a surrogate pair.
    stem = stem.slice(0, -1).replace(/[\uD800-\uDBFF]$/, '');
  }
  stem = stem.trimEnd();
  return stem === '' ? `${FALLBACK_NAME}${ext}` : `${stem}${ext}`;
};

/** Where an upload is stored, relative to the workspace folder. */
export const uploadPath = (uploadId: UploadId, name: string): string =>
  `${UPLOADS_DIR}/${uploadId}/${uploadFileName(name)}`;

export const UploadQuery = z.object({ name: z.string().min(1).max(1024) });
export type UploadQuery = z.infer<typeof UploadQuery>;

export const UploadResponse = z.object({ path: WorkspaceFilePath });
export type UploadResponse = z.infer<typeof UploadResponse>;
