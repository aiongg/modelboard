import {
  FILE_SIDEBAR_MIN_WIDTH,
  type DiffFileResponse,
  type DiffFilesResponse,
  type FileLanguage,
  type FileSidebar,
  type GithubDiffFileResponse,
} from '@modelboard/shared';

/** Narrower viewers show the sidebar as a drawer over the code. */
export const DOCK_MIN_WIDTH = 640;
/** The code keeps at least this much room beside a docked sidebar. */
export const CODE_MIN_WIDTH = 240;

export interface SidebarLayoutInput {
  /** The viewer's width; 0 before it is laid out. */
  readonly viewerWidth: number;
  /** The saved width and whether it shows, for wide viewers. */
  readonly sidebar: FileSidebar;
  /** Whether a narrow viewer's drawer is open. */
  readonly drawerOpen: boolean;
  /** The width while the sidebar's edge is dragged. */
  readonly dragWidth: number | null;
}

export interface SidebarLayout {
  /** The sidebar is a drawer over the code. */
  readonly narrow: boolean;
  /** The sidebar shows beside the code. */
  readonly docked: boolean;
  readonly shows: boolean;
  /** The docked sidebar's width. */
  readonly width: number;
}

export const sidebarLayout = ({
  viewerWidth,
  sidebar,
  drawerOpen,
  dragWidth,
}: SidebarLayoutInput): SidebarLayout => {
  const narrow = viewerWidth > 0 && viewerWidth < DOCK_MIN_WIDTH;
  const docked = !narrow && sidebar.open;
  return {
    narrow,
    docked,
    shows: docked || (narrow && drawerOpen),
    width: Math.max(
      FILE_SIDEBAR_MIN_WIDTH,
      Math.min(dragWidth ?? sidebar.width, viewerWidth - CODE_MIN_WIDTH),
    ),
  };
};

/** What a viewer's diff pane shows. */
export type DiffPane =
  | { readonly kind: 'loading' }
  | { readonly kind: 'binary' }
  | { readonly kind: 'tooLarge' }
  | { readonly kind: 'failed'; readonly message: string }
  | {
      readonly kind: 'diff';
      readonly original: string;
      readonly modified: string;
      readonly language: FileLanguage | null;
    };

/** `detail` is the last answer for the file's diff, `failure` why the last read failed. */
export const diffPane = (
  detail: DiffFileResponse | GithubDiffFileResponse | null,
  failure: string | null,
): DiffPane => {
  if (detail?.ok === true) {
    if (detail.original.binary || detail.modified.binary) return { kind: 'binary' };
    if (detail.original.tooLarge || detail.modified.tooLarge) return { kind: 'tooLarge' };
    return {
      kind: 'diff',
      original: detail.original.text ?? '',
      modified: detail.modified.text ?? '',
      language: detail.language,
    };
  }
  if (detail?.ok === false) return { kind: 'failed', message: detail.message };
  if (failure !== null) return { kind: 'failed', message: failure };
  return { kind: 'loading' };
};

/**
 * The diff shown for `path` is of a file gone from the working tree, so there is no plain file to
 * go back to. Before the diff has loaded, the status list says.
 */
export const diffFileDeleted = (
  detail: DiffFileResponse | null,
  changes: DiffFilesResponse | null,
  path: string,
): boolean =>
  detail?.ok
    ? detail.file.status === 'D'
    : (changes?.ok ? changes.files : []).find((f) => f.path === path)?.status === 'D';
