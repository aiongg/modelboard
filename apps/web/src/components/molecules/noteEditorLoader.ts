import type * as NoteEditorModule from '../atoms/noteEditor.ts';

let loaded: typeof NoteEditorModule | null = null;
let loading: Promise<unknown> | null = null;

/**
 * Starts loading the note editor. Call it before the user can ask to edit (when a note shows):
 * the editor has to be created inside the click or key press that opens it, or phones won't open
 * the keyboard, so it can't wait for the download then.
 */
export const preloadNoteEditor = (): void => {
  loading ??= import('../atoms/noteEditor.ts').then(
    (module) => {
      loaded = module;
    },
    () => {
      // Offline or mid-deploy: the next note to show tries again.
      loading = null;
    },
  );
};

/** The note editor module, once loaded; until then notes are edited in a plain textarea. */
export const loadedNoteEditor = (): typeof NoteEditorModule | null => loaded;
