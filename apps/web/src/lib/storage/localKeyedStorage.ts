import type { z } from 'zod';
import type { KeyedStorage } from '../ports/keyedStorage.ts';

/** localStorage may be missing, full or blocked (private mode); every access is guarded. */
export const createLocalKeyedStorage = <T>(name: string, schema: z.ZodType<T>): KeyedStorage<T> => {
  const prefix = `modelboard:${name}:`;
  return {
    loadAll() {
      try {
        const storage = globalThis.localStorage;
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
