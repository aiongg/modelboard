import { describe, expect, it } from 'vitest';
import { shellColumns, toggleSide, type ShellPrefs } from './shellLayout.ts';

const prefs: ShellPrefs = {
  navOpen: true,
  railOpen: true,
  navWidth: 264,
  railWidth: 560,
  lastOpened: 'rail',
};

describe('shellColumns', () => {
  it('shows both sides when they fit, shrinking the rail first', () => {
    expect(shellColumns(prefs, 1920, true)).toEqual({
      navShown: true,
      railShown: true,
      navWidth: 264,
      railWidth: 560,
    });
    expect(shellColumns(prefs, 1400, true)).toMatchObject({ navShown: true, railWidth: 536 });
    expect(shellColumns(prefs, 1344, true)).toMatchObject({ navShown: true, railWidth: 480 });
  });

  it('shows only the side opened last below nav + 600 + 480, keeping both preferences', () => {
    expect(shellColumns(prefs, 1280, true)).toMatchObject({
      navShown: false,
      railShown: true,
      railWidth: 560,
    });
    expect(shellColumns({ ...prefs, lastOpened: 'nav' }, 1280, true)).toMatchObject({
      navShown: true,
      railShown: false,
    });
  });

  it('ignores the rail where the page has none', () => {
    expect(shellColumns(prefs, 1000, false)).toMatchObject({ navShown: true, railShown: false });
  });

  it('clamps a stored nav width', () => {
    expect(shellColumns({ ...prefs, navWidth: 900 }, 2400, true).navWidth).toBe(400);
  });
});

describe('toggleSide', () => {
  it('opens a hidden side as the last opened, so it wins on a narrow screen', () => {
    const narrow = 1280;
    const shown = shellColumns(prefs, narrow, true);
    expect(shown.navShown).toBe(false);
    const next = toggleSide(prefs, 'nav', shown.navShown);
    expect(next).toMatchObject({ navOpen: true, railOpen: true, lastOpened: 'nav' });
    expect(shellColumns(next, narrow, true)).toMatchObject({ navShown: true, railShown: false });
    expect(shellColumns(next, 1920, true)).toMatchObject({ navShown: true, railShown: true });
  });

  it('closes a shown side', () => {
    expect(toggleSide(prefs, 'rail', true)).toMatchObject({ railOpen: false, navOpen: true });
  });
});
