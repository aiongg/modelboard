import { withProjectNames } from '@modelboard/shared';
import type { PendingUpload, PendingUploadStorage } from '../ports/uploadGateway.ts';

const DB_NAME = 'modelboard-uploads';
const STORE = 'pending';

const request = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => {
      resolve(req.result);
    };
    req.onerror = () => {
      reject(req.error ?? new Error('IndexedDB request failed'));
    };
  });

const isPending = (value: unknown): value is PendingUpload =>
  typeof value === 'object' &&
  value !== null &&
  'itemId' in value &&
  'uploadId' in value &&
  'projectId' in value &&
  'name' in value &&
  'file' in value &&
  value.file instanceof Blob;

/**
 * Pending uploads in IndexedDB, which holds files far larger than localStorage. Where IndexedDB
 * is missing or refuses (private browsing), uploads live only as long as the page.
 */
export const createIndexedDbUploadStorage = (): PendingUploadStorage => {
  let opened: Promise<IDBDatabase> | null = null;
  const db = (): Promise<IDBDatabase> => {
    opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore(STORE, { keyPath: 'itemId' });
      };
      open.onsuccess = () => {
        resolve(open.result);
      };
      open.onerror = () => {
        reject(open.error ?? new Error('IndexedDB unavailable'));
      };
    });
    return opened;
  };
  const store = async (mode: IDBTransactionMode): Promise<IDBObjectStore> =>
    (await db()).transaction(STORE, mode).objectStore(STORE);

  return {
    async loadAll() {
      try {
        const all = await request((await store('readonly')).getAll());
        return all.map(withProjectNames).filter(isPending);
      } catch {
        return [];
      }
    },
    async save(upload) {
      try {
        await request((await store('readwrite')).put({ ...upload }));
      } catch {
        // Kept for this page only.
      }
    },
    async remove(itemId) {
      try {
        await request((await store('readwrite')).delete(itemId));
      } catch {
        // Nothing to remove.
      }
    },
  };
};
