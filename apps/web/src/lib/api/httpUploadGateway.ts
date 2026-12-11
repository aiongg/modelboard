import { apiPaths, UploadResponse } from '@modelboard/shared';
import type { UploadGateway } from '../ports/uploadGateway.ts';
import { GatewayError } from '../ports/errors.ts';
import { ApiError } from './httpClient.ts';
import type { MachineRouter } from './machineRouter.ts';
import { ApiErrorBody } from '@modelboard/shared';

/** Uploads stall on bad connections; give up after this long without finishing. */
const UPLOAD_TIMEOUT_MS = 10 * 60_000;

const parse = (text: string): unknown => {
  try {
    return text === '' ? undefined : (JSON.parse(text) as unknown);
  } catch {
    return undefined;
  }
};

/** Raw-body PUTs over XMLHttpRequest, which, unlike fetch, reports upload progress. */
export const createHttpUploadGateway = (
  options: { baseUrl?: string; onUnauthorized?: () => void; router?: MachineRouter } = {},
): UploadGateway => ({
  upload: (workspaceId, uploadId, name, file, { onProgress, signal } = {}) =>
    new Promise<string>((resolve, reject) => {
      const path = apiPaths.workspaceUpload(workspaceId, uploadId, name);
      const machine = options.router?.target(path) ?? null;
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', `${options.baseUrl ?? ''}${options.router?.path(path) ?? path}`);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('Accept', 'application/json');
      xhr.timeout = UPLOAD_TIMEOUT_MS;
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total);
      };
      xhr.onload = () => {
        const body = parse(xhr.responseText);
        const error = ApiErrorBody.safeParse(body);
        if (machine !== null) {
          const unavailable = error.success && error.data.error.code === 'machine_unavailable';
          options.router?.reached(machine, !unavailable);
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          const parsed = UploadResponse.safeParse(body);
          if (parsed.success) resolve(parsed.data.path);
          else reject(new ApiError('invalid_response', `PUT ${path} returned an unexpected body`));
          return;
        }
        if (xhr.status === 401) options.onUnauthorized?.();
        const message =
          xhr.status === 413
            ? 'The file is too large to upload'
            : error.success
              ? error.data.error.message
              : `Upload failed with HTTP ${String(xhr.status)}`;
        reject(
          new ApiError('http', message, {
            status: xhr.status,
            ...(error.success && { body: error.data }),
          }),
        );
      };
      xhr.onerror = () => {
        reject(new ApiError('network', 'Upload failed: network unavailable'));
      };
      xhr.ontimeout = () => {
        reject(new ApiError('timeout', 'Upload timed out'));
      };
      xhr.onabort = () => {
        reject(new GatewayError('Upload cancelled', false));
      };
      signal?.addEventListener('abort', () => {
        xhr.abort();
      });
      xhr.send(file);
    }),
});
