import { describe, expect, it } from 'vitest';
import { keyLabel, matchShortcut, resolveBindings, type KeyPress } from './shortcuts.ts';

const press = (key: string, extra: Partial<KeyPress> = {}): KeyPress => ({
  key,
  code: '',
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
  isComposing: false,
  ...extra,
});

const defaults = resolveBindings();
const pc = { typing: false, mac: false };
const mac = { typing: false, mac: true };

describe('matchShortcut', () => {
  it('reads Mod as Cmd on a Mac and Ctrl elsewhere', () => {
    expect(matchShortcut(press('k', { ctrlKey: true }), pc, defaults)).toBe('omniSearch');
    expect(matchShortcut(press('k', { metaKey: true }), pc, defaults)).toBeNull();
    expect(matchShortcut(press('k', { metaKey: true }), mac, defaults)).toBe('omniSearch');
    expect(matchShortcut(press('k', { ctrlKey: true }), mac, defaults)).toBeNull();
  });

  it('keeps single keys out of text fields but lets Mod+K and Escape through', () => {
    const typing = { typing: true, mac: false };
    expect(matchShortcut(press('a'), pc, defaults)).toBe('newAgent');
    expect(matchShortcut(press('a'), typing, defaults)).toBeNull();
    expect(matchShortcut(press('/'), typing, defaults)).toBeNull();
    expect(matchShortcut(press('Enter'), typing, defaults)).toBeNull();
    expect(matchShortcut(press('k', { ctrlKey: true }), typing, defaults)).toBe('omniSearch');
    expect(matchShortcut(press('Escape'), typing, defaults)).toBe('escape');
  });

  it('tells board levels on Alt+digit from workspace tabs on the digit, also on a Mac', () => {
    expect(matchShortcut(press('2', { code: 'Digit2' }), pc, defaults)).toBe('tab2');
    expect(matchShortcut(press('2', { code: 'Digit2', altKey: true }), pc, defaults)).toBe(
      'levelScan',
    );
    expect(matchShortcut(press('™', { code: 'Digit2', altKey: true }), mac, defaults)).toBe(
      'levelScan',
    );
    expect(matchShortcut(press('ArrowLeft', { altKey: true }), mac, defaults)).toBe('screenLeft');
  });

  it('needs the exact modifiers for letters, but not Shift for typed symbols', () => {
    expect(matchShortcut(press('A', { shiftKey: true }), pc, defaults)).toBeNull();
    expect(matchShortcut(press('n', { altKey: true }), pc, defaults)).toBeNull();
    // `/` is Shift+7 on a German layout.
    expect(matchShortcut(press('/', { shiftKey: true }), pc, defaults)).toBe('omniSearchSlash');
    expect(matchShortcut(press('Enter', { shiftKey: true }), pc, defaults)).toBeNull();
  });

  it('switches tabs with 1-9 and steps windows while a bracket is held', () => {
    expect(matchShortcut(press('3'), pc, defaults)).toBe('tab3');
    expect(matchShortcut(press('0'), pc, defaults)).toBeNull();
    expect(matchShortcut(press(']', { repeat: true }), pc, defaults)).toBe('nextWindow');
    expect(matchShortcut(press('a', { repeat: true }), pc, defaults)).toBeNull();
  });

  it('zooms with Shift+2 by key position, whatever character the layout types', () => {
    const shift2 = (key: string) => press(key, { code: 'Digit2', shiftKey: true });
    expect(matchShortcut(shift2('@'), pc, defaults)).toBe('zoomToWindow');
    expect(matchShortcut(shift2('"'), pc, defaults)).toBe('zoomToWindow');
    expect(matchShortcut(press('2', { code: 'Digit2' }), pc, defaults)).toBe('tab2');
    // AZERTY types `é` on that key and needs Shift for the digit.
    expect(matchShortcut(press('é', { code: 'Digit2' }), pc, defaults)).toBe('tab2');
  });

  it('falls back to the physical key on layouts without Latin letters', () => {
    expect(matchShortcut(press('л', { code: 'KeyK', ctrlKey: true }), pc, defaults)).toBe(
      'omniSearch',
    );
  });

  it('uses overrides and skips unbound shortcuts', () => {
    const bindings = resolveBindings({ newAgent: 'Shift+G', omniSearch: null });
    expect(matchShortcut(press('a'), pc, bindings)).toBeNull();
    expect(matchShortcut(press('G', { shiftKey: true }), pc, bindings)).toBe('newAgent');
    expect(matchShortcut(press('k', { ctrlKey: true }), pc, bindings)).toBeNull();
  });

  it('ignores keys pressed while an input method composes text', () => {
    expect(matchShortcut(press('Escape', { isComposing: true }), pc, defaults)).toBeNull();
  });
});

describe('keyLabel', () => {
  it('shows Mac symbols on a Mac and names elsewhere', () => {
    expect(keyLabel('Mod+K', true)).toEqual({ text: '⌘K', aria: 'Meta+K' });
    expect(keyLabel('Mod+K', false)).toEqual({ text: 'Ctrl+K', aria: 'Control+K' });
    expect(keyLabel('Mod++', false)).toEqual({ text: 'Ctrl++', aria: 'Control+Plus' });
  });
});
