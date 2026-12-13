/** Side nav width: default and drag limits. */
export const NAV_WIDTH_DEFAULT = 264;
export const NAV_WIDTH_MIN = 200;
export const NAV_WIDTH_MAX = 400;
/** Context rail width: default and the least it shrinks or drags to. */
export const RAIL_WIDTH_DEFAULT = 560;
export const RAIL_WIDTH_MIN = 480;
/** The main column (chat) never gets narrower than this while both sides show. */
export const MAIN_MIN = 600;

export type ShellSide = 'nav' | 'rail';

/** What the device remembers: each side's open preference and width, and which opened last. */
export interface ShellPrefs {
  readonly navOpen: boolean;
  readonly railOpen: boolean;
  readonly navWidth: number;
  readonly railWidth: number;
  readonly lastOpened: ShellSide;
}

/** What shows at a viewport width. */
export interface ShellColumns {
  readonly navShown: boolean;
  readonly railShown: boolean;
  readonly navWidth: number;
  readonly railWidth: number;
}

export const clampNavWidth = (width: number): number =>
  Math.round(Math.min(NAV_WIDTH_MAX, Math.max(NAV_WIDTH_MIN, width)));

/** The rail's drag limit: at least its minimum, at most what leaves the main column its minimum. */
export const clampRailWidth = (width: number, viewport: number): number =>
  Math.round(Math.max(RAIL_WIDTH_MIN, Math.min(width, viewport - MAIN_MIN)));

/**
 * The side nav and context rail at viewport width `viewport`. `railAvailable` is false where
 * the page has no rail (the board). Both show while the viewport fits nav + `MAIN_MIN` + the
 * rail's minimum; the rail shrinks towards its minimum first. Below that, only the side opened
 * last shows; the other keeps its preference, so widening brings it back.
 */
export const shellColumns = (
  prefs: ShellPrefs,
  viewport: number,
  railAvailable: boolean,
): ShellColumns => {
  const navWidth = clampNavWidth(prefs.navWidth);
  const railWanted = railAvailable && prefs.railOpen;
  let navShown = prefs.navOpen;
  let railShown = railWanted;
  if (navShown && railShown && viewport < navWidth + MAIN_MIN + RAIL_WIDTH_MIN) {
    navShown = prefs.lastOpened === 'nav';
    railShown = !navShown;
  }
  const room = viewport - MAIN_MIN - (navShown ? navWidth : 0);
  const railWidth = Math.round(
    Math.max(RAIL_WIDTH_MIN, Math.min(Math.max(prefs.railWidth, RAIL_WIDTH_MIN), room)),
  );
  return { navShown, railShown, navWidth, railWidth };
};

/**
 * The prefs after the user presses `side`'s toggle: a shown side closes; a hidden one opens
 * (also when its preference was open but the other side hid it) and becomes the last opened.
 */
export const toggleSide = (prefs: ShellPrefs, side: ShellSide, shown: boolean): ShellPrefs => {
  const key = side === 'nav' ? 'navOpen' : 'railOpen';
  return shown ? { ...prefs, [key]: false } : { ...prefs, [key]: true, lastOpened: side };
};
