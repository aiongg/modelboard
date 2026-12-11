/** Small records that outlive the page, written one by one so open tabs don't overwrite each other. */
export interface KeyedStorage<T> {
  loadAll(): [key: string, value: T][];
  save(key: string, value: T): void;
  remove(key: string): void;
}
