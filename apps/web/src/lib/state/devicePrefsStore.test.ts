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
