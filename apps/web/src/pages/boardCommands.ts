import type { ItemId } from '@modelboard/shared';
import type { BoardLevel } from '../lib/core/boardLevels.ts';

/**
 * What the shown board does for shortcuts and the omni-search. `WorkspacePage` hands it to the
 * shell page while it is mounted.
 */
export interface BoardCommands {
  newAgent(): void;
  newNote(): void;
  newFile(): void;
  newDiff(): void;
  tidy(): void;
  reflow(): void;
  /** Large screens: lays every window out in screens (`arrangeIntoScreens`). */
  arrangeIntoScreens(): void;
  /** Opens a workspace file in a new window near the viewport centre. */
  openFile(path: string): void;
  /** Large screens pan to the window and make it active; small screens open it full screen. */
  showItem(itemId: ItemId): void;
  /**
   * Opens a new agent window with `text` as its unsent draft and focuses the composer; `files`
   * are attached to the draft as uploads.
   */
  newChat(text: string, files?: readonly File[]): void;
  /** Makes the next (1) or previous (-1) window in reading order active and pans to it. */
  stepWindow(step: 1 | -1): void;
  /**
   * Large screens: Work on the active window's cell (small screens without levels: fills the
   * screen with it). False when there is none.
   */
  zoomToWindow(): boolean;
  /** Reverts the last window close, move, resize, Tidy or Arrange. False when there is none. */
  undo(): boolean;
  /**
   * Large screens: one level out; small screens: back to the view before the last zoom to a
   * window. False when there is nowhere to go.
   */
  returnFromZoom(): boolean;
  /** Large screens: glides to `level`. False on small screens. */
  setLevel(level: BoardLevel): boolean;
  /** Large screens in Work: glides to the neighbouring cell. False elsewhere. */
  moveCell(cols: number, rows: number): boolean;
}
