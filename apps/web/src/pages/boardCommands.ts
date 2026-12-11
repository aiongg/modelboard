import type { ItemId } from '@modelboard/shared';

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
  /** Large screens: fills the screen with the active window. False when there is none. */
  zoomToWindow(): boolean;
  /** Reverts the last window close, move, resize, Tidy or Arrange. False when there is none. */
  undo(): boolean;
  /** Large screens: back to the view before the last zoom to a window. False when there was none. */
  returnFromZoom(): boolean;
}
