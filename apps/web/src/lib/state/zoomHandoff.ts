import { ZoomHandoff } from '../core/zoomHandoff.ts';

/**
 * The app's one hand-off of the zoom between board tiles and task or chat views. Pages read it;
 * the board does not need the task view, nor the task view the board.
 */
export const zoomHandoff = new ZoomHandoff();
