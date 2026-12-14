import { describe, expect, it } from 'vitest';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import { DevicePrefsStore, type DevicePrefValue } from './devicePrefsStore.svelte.ts';

const memory = (initial: [string, DevicePrefValue][] = []) => {
  const map = new Map(initial);
  const storage: KeyedStorage<DevicePrefValue> = {
    loadAll: () => [...map],
    save: (key, value) => void map.set(key, value),
    remove: (key) => void map.delete(key),
  };
  return { map, storage };
};

describe('DevicePrefsStore note fold state', () => {
  it('keeps a note shown in full across a reload', () => {
    const { storage } = memory();
    new DevicePrefsStore(storage).setNoteFull('a', true);
    const again = new DevicePrefsStore(storage);
    expect(again.noteFull).toEqual(['a']);
    again.setNoteFull('a', false);
    expect(new DevicePrefsStore(storage).noteFull).toEqual([]);
  });

  it('drops the oldest notes past the cap', () => {
    const initial: [string, number][] = Array.from({ length: 305 }, (_, i) => [
      `noteFolded:n${String(i)}`,
      i + 1,
    ]);
    const { map, storage } = memory(initial);
    const store = new DevicePrefsStore(storage);
    expect(store.noteFolded).toHaveLength(300);
    expect(store.noteFolded).not.toContain('n0');
    expect(map.has('noteFolded:n0')).toBe(false);
    store.setNoteFolded('new', true);
    expect(store.noteFolded).toHaveLength(300);
    expect(store.noteFolded).toContain('new');
  });
});

describe('DevicePrefsStore side nav', () => {
  it('keeps the Older fold open across a reload', () => {
    const { storage } = memory();
    new DevicePrefsStore(storage).setNavOlderOpen(true);
    const again = new DevicePrefsStore(storage);
    expect(again.navOlderOpen).toBe(true);
    again.setNavOlderOpen(false);
    expect(new DevicePrefsStore(storage).navOlderOpen).toBe(false);
  });
});
