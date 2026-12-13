import type { z } from 'zod';
import type { KeyedStorage } from '../ports/keyedStorage.ts';

/**
 * localStorage may be missing, full or blocked (private mode); every access is guarded. Records
 * saved under `formerName` move to `name` when first loaded.
 */
export const createLocalKeyedStorage = <T>(
  name: string,
  schema: z.ZodType<T>,
  formerName?: string,
): KeyedStorage<T> => {
  const prefix = `modelboard:${name}:`;
  const formerPrefix = formerName === undefined ? null : `modelboard:${formerName}:`;
  return {
    loadAll() {
      try {
        const storage = globalThis.localStorage;
        if (formerPrefix !== null) {
          for (const key of Object.keys(storage).filter((k) => k.startsWith(formerPrefix))) {
            const value = storage.getItem(key);
            if (value !== null) storage.setItem(prefix + key.slice(formerPrefix.length), value);
            storage.removeItem(key);
          }
        }
        return Object.keys(storage)
          .filter((key) => key.startsWith(prefix))
          .flatMap((key): [string, T][] => {
            const parsed = schema.safeParse(JSON.parse(storage.getItem(key) ?? 'null'));
            return parsed.success ? [[key.slice(prefix.length), parsed.data]] : [];
          });
      } catch {
        return [];
      }
    },
    save(key, value) {
      try {
        globalThis.localStorage.setItem(prefix + key, JSON.stringify(value));
      } catch {
        // Storage unavailable: the record lives only as long as the page.
      }
    },
    remove(key) {
      try {
        globalThis.localStorage.removeItem(prefix + key);
      } catch {
        // As above.
      }
    },
  };
};
