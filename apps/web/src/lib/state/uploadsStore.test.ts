import { newItemId, newUploadId, newWorkspaceId } from '@modelboard/shared';
import type { ItemId } from '@modelboard/shared';
import { expect, it, vi } from 'vitest';
import { GatewayError } from '../ports/errors.ts';
import type { PendingUpload, PendingUploadStorage, UploadGateway } from '../ports/uploadGateway.ts';
import { UploadsStore } from './uploadsStore.svelte.ts';

const memory = (): PendingUploadStorage & { records: Map<ItemId, PendingUpload> } => {
  const records = new Map<ItemId, PendingUpload>();
  return {
    records,
    loadAll: () => Promise.resolve([...records.values()]),
    save: (upload) => Promise.resolve(void records.set(upload.itemId, upload)),
    remove: (itemId) => Promise.resolve(void records.delete(itemId)),
  };
};

it('resumes an upload after a reload with the same id, and retries a failed one', async () => {
  const storage = memory();
  const upload: PendingUpload = {
    itemId: newItemId(),
    uploadId: newUploadId(),
    workspaceId: newWorkspaceId(),
    name: 'shot.png',
    file: new Blob(['png']),
  };
  const hanging = vi.fn<UploadGateway['upload']>(() => new Promise(() => undefined));
  new UploadsStore({ upload: hanging }, storage).start(upload);
  await vi.waitFor(() => {
    expect(storage.records.size).toBe(1);
  });

  const upload2 = vi
    .fn<UploadGateway['upload']>()
    .mockRejectedValueOnce(new GatewayError('offline', true))
    .mockResolvedValue('.modelboard/uploads/x/shot.png');
  const after = new UploadsStore({ upload: upload2 }, storage);
  await after.resume();
  expect(upload2.mock.calls[0]?.slice(0, 3)).toEqual(hanging.mock.calls[0]?.slice(0, 3));
  expect(after.states.get(upload.itemId)).toMatchObject({ error: 'offline', retryable: true });

  after.retryFailed();
  await vi.waitFor(() => {
    expect(after.states.has(upload.itemId)).toBe(false);
  });
  expect(storage.records.size).toBe(0);
});
