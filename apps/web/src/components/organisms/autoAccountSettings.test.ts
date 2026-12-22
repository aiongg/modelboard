// @vitest-environment happy-dom
import { DEFAULT_SETTINGS, type UpdateSettingsPatch } from '@modelboard/shared';
import { flushSync, mount, unmount } from 'svelte';
import { expect, it } from 'vitest';
import AutoAccountSettings from './AutoAccountSettings.svelte';

it('saves a whole number typed into a field and puts anything else back', async () => {
  const patches: UpdateSettingsPatch[] = [];
  const target = document.body.appendChild(document.createElement('div'));
  const app = mount(AutoAccountSettings, {
    target,
    props: {
      settings: { ...DEFAULT_SETTINGS, autoAccount: true },
      onChange: (patch: UpdateSettingsPatch) => patches.push(patch),
    },
  });
  const type = (field: string, text: string): string => {
    const input = target.querySelector<HTMLInputElement>(`#auto-account-${field}`);
    if (!input) throw new Error(`no field ${field}`);
    input.focus();
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.blur();
    flushSync();
    return input.value;
  };
  flushSync();

  type('newChatFullPercent', '90');
  type('chatFullPercent', '95');
  type('handoffAboveTokens', '150');
  expect(patches).toEqual([
    { newChatFullPercent: 90 },
    { chatFullPercent: 95 },
    { handoffAboveTokens: 150_000 },
  ]);

  // The settings are still the defaults here, so that is what a refused entry goes back to.
  for (const text of ['', '0', '101', '9.5']) {
    expect(type('newChatFullPercent', text)).toBe('98');
  }
  expect(patches).toHaveLength(3);
  await unmount(app);
});
