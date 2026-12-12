import type { BoardLevel } from './boardLevels.ts';

/**
 * What a large screen's window shows at each level: its working UI in Work, a compact card of
 * its kind in Scan, its icon and title in Overview.
 */
export type WindowFace = 'live' | 'card' | 'title';

export const LEVEL_FACE: Readonly<Record<BoardLevel, WindowFace>> = {
  work: 'live',
  scan: 'card',
  overview: 'title',
};

/** The least zoom whose UI scale a window takes: on smaller canvases text shrinks instead. */
export const MIN_LIVE_ZOOM = 0.5;

/**
 * How much larger a working window lays out its UI at board zoom `zoom` (Work's), so text keeps
 * its CSS size on screen.
 */
export const uiScale = (zoom: number): number => 1 / Math.max(zoom, MIN_LIVE_ZOOM);

/** Screen pixels of a Scan card's body text. */
export const CARD_TEXT_PX = 12;
/** CSS pixels of the body text cards lay out (`--text-md`). */
const CARD_BODY_CSS_PX = 16;

/** How much larger a card lays out its content at board zoom `zoom` (Scan's). */
export const cardScale = (zoom: number): number => CARD_TEXT_PX / CARD_BODY_CSS_PX / zoom;
