import type { ProjectId } from '@modelboard/shared';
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
  it('keeps the group, the opened rows and the recent chat projects across a reload', () => {
    const { storage } = memory();
    const store = new DevicePrefsStore(storage);
    store.setNavGroup('g1');
    store.setNavNodeOpen('f:x', false);
    store.noteChatStarted('a' as ProjectId);
    store.noteChatStarted('b' as ProjectId);
    store.noteChatStarted('a' as ProjectId);
    const again = new DevicePrefsStore(storage);
    expect(again.navGroup).toBe('g1');
    expect(again.navNodeOpen('f:x', true)).toBe(false);
    expect(again.navNodeOpen('f:y', true)).toBe(true);
    expect(again.recentChatProjects).toEqual(['a', 'b']);
  });
});
