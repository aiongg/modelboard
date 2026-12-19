import type {
  BoardItem,
  DiffData,
  ItemId,
  ItemKind,
  NoteColor,
  NoteItem,
} from '@modelboard/shared';
import type { Component } from 'svelte';
import type { Quote } from '../lib/core/quotes.ts';
import type {
  DiffWindowView,
  IconComponent,
  OpenInRail,
  ProjectFilesActions,
  ProjectFilesData,
  RailNoteView,
} from '../components/types.ts';
import type {
  GithubDetailView,
  GithubDiffAccess,
  GithubSummaryAccess,
  GithubView,
} from '../lib/state/githubStore.svelte.ts';

/** What a card's view in the context rail may use; supplied by the task page over the stores. */
export interface RailCardContext {
  /** The task's project's files (file ranges, images, pointers). */
  readonly files: ProjectFilesData;
  readonly fileActions: ProjectFilesActions;
  /** The project folder's name, the file viewer's first crumb. */
  readonly rootName: string;
  readonly diffView: (data: DiffData) => DiffWindowView;
  readonly onDiffLoad: (data: DiffData) => void;
  readonly github: (repo: string, items: readonly number[]) => GithubView;
  readonly githubDetail: (repo: string, number: number) => GithubDetailView;
  readonly onGithubDetailLoad: (repo: string, number: number, updatedAt: string | null) => void;
  readonly githubDiff: (repo: string) => GithubDiffAccess;
  readonly githubSummaries: (repo: string) => GithubSummaryAccess;
  readonly onGithubRefresh: (repo: string, items: readonly number[]) => void;
  readonly note: (card: NoteItem) => RailNoteView;
  readonly onNoteText: (id: ItemId, text: string) => void;
  readonly onNoteCommit: (id: ItemId) => void;
  readonly onNoteFull: (id: ItemId, full: boolean) => void;
  readonly onNoteColor: (id: ItemId, color: NoteColor) => void;
  readonly onNotePin: (id: ItemId, pinned: boolean) => void;
  readonly onNoteChat: (id: ItemId, shown: boolean) => void;
  readonly onNoteLarge: (card: NoteItem) => void;
  /** Deletes the note, with Undo. */
  readonly onNoteDelete: (card: NoteItem) => void;
  /** Quotes lines of a file or diff into the task's chat; absent: no Quote button. */
  readonly onQuote?: ((quote: Quote) => void) | undefined;
  /** Small screens: menus open as sheets. */
  readonly compact: boolean;
  readonly onOpen: OpenInRail;
}

export interface RailCardProps<T extends BoardItem = BoardItem> {
  readonly card: T;
  readonly ctx: RailCardContext;
}

/** How the rail lists and shows one kind of card. */
export interface RailCardEntry<K extends ItemKind> {
  readonly icon: IconComponent;
  readonly view: Component<RailCardProps<Extract<BoardItem, { kind: K }>>>;
}
