import type { LucideProps } from '@lucide/svelte';
import type { TextRun } from '../lib/core/history.ts';
import type {
  Account,
  QuotaReading,
  AllFilesResponse,
  SearchFilesResponse,
  Agent,
  AgentConfigFields,
  AgentEntry,
  AgentId,
  AgentStatus,
  AskAnswer,
  AskId,
  AskKind,
  DiffFileResponse,
  DiffFilesResponse,
  FileEntry,
  GitBranch,
  HistoryRole,
  ItemId,
  MessageId,
  ModelOption,
  PermissionRequestId,
  SlashCommand,
  BoardSlotRef,
  ProjectColor,
  ProjectId,
  ItemKind,
  TaskId,
  TaskStatus,
} from '@modelboard/shared';
import type { Component, Snippet } from 'svelte';
import type { Attachment } from 'svelte/attachments';
import type { AgentActivity } from '../lib/core/agentStatus.ts';
import type { WrittenItem } from '../lib/core/boardWrites.ts';
import type { FileRef } from '../lib/core/fileRefs.ts';
import type { ItemChip } from '../lib/core/itemChips.ts';
import type { Loadable } from '../lib/core/loadable.ts';
import type { FileShown } from '../lib/state/filesStore.svelte.ts';
import type { ColdLimits } from '../lib/core/pickup.ts';
import type { AskLineOption, ReportedCard } from '../lib/core/protocolLines.ts';
import type { OpenInRail, RailTarget } from '../lib/core/railStack.ts';
import type { ShortcutId } from '../lib/core/shortcuts.ts';
import type { AttachedItem, LiveDelta, OutgoingMessage } from '../lib/core/transcript.ts';

// Shared prop types live in .ts files: typed linting cannot see types exported from .svelte.

export type { FileShown };

/** Any lucide icon component, e.g. `import StickyNote from '@lucide/svelte/icons/sticky-note'`. */
export type IconComponent = Component<LucideProps>;

export type StatusTone = 'idle' | 'ok' | 'busy' | 'warning' | 'danger';

/** A row of an `OverflowMenu`: it either runs an action or opens a second step. */
export interface MenuRow {
  /** Unique within the menu. */
  id: string;
  label: string;
  icon: IconComponent;
  /** Secondary text at the row's end, e.g. the current choice. */
  detail?: string | undefined;
  /** Replaces the rows, under a Back row; `close` shuts the menu after a pick. */
  submenu?: Snippet<[close: () => void]> | undefined;
  /** Runs after the menu has closed. */
  onSelect?: (() => void) | undefined;
}

/** A tool is data: the rail renders one button per definition. */
export interface ToolDefinition<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: IconComponent;
  /** The global shortcut that does what the tool does. */
  readonly shortcut: ShortcutId | null;
  /** `primary` tools are filled with the accent colour and set apart from the rest. */
  readonly variant?: 'primary';
}

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

/** A project as lists and tabs show it. */
export interface ProjectView {
  readonly id: string;
  /** Tab label or folder name. */
  readonly label: string;
  /** `~/…` path. */
  readonly path: string;
  readonly open: boolean;
  /** The project shown now. */
  readonly current: boolean;
  /** Link to the project's route, for middle-click and copy link. */
  readonly href: string;
  /** The most urgent activity among its chats. */
  readonly activity: AgentActivity;
  /** Name of the other machine it lives on; null on this instance. */
  readonly machine: string | null;
  /** Its machine can't be reached now. */
  readonly offline: boolean;
}

/** A computer a folder can be opened on: this instance or another machine. */
export interface MachineChoice {
  readonly id: string;
  readonly name: string;
  readonly online: boolean;
}

/** A chat as the navigation lists it. */
export interface ChatView {
  readonly id: string;
  readonly title: string;
  /** Time since its last activity, e.g. "3 h ago". */
  readonly elapsed: string;
  /** Message text that matched the search, when it matched there. */
  readonly snippet: string | null;
  readonly activity: AgentActivity;
  readonly status: AgentStatus;
  /** Start of the running turn, for its time so far. */
  readonly turnStartedAt: string | null;
  /** The chat has no window on the board. */
  readonly closed: boolean;
}

/** A chat of any project, as the navigation lists it among other projects' chats. */
export interface ProjectChatView {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  /** Name of the chat's project. */
  readonly project: string;
  /** Time since its last activity, e.g. "3 h ago". */
  readonly elapsed: string;
  readonly activity: AgentActivity;
  readonly status: AgentStatus;
  readonly turnStartedAt: string | null;
  readonly closed: boolean;
}

/** A tab of small screens' tab bar. */
export interface TabView {
  readonly id: string;
  readonly label: string;
  readonly icon: IconComponent;
  readonly current: boolean;
  /** A count on the icon, e.g. the chats that need the user; none at 0. */
  readonly badge: number;
  /** What the count counts, read after it by screen readers: "need you". */
  readonly badgeLabel: string;
}

/** The close button of a window selected on a small screen. */
export interface WindowRemoval {
  readonly label: string;
  readonly icon: IconComponent;
  /** What would be lost, asked before removing; null removes at once. */
  readonly warning: string | null;
  readonly confirmLabel: string;
  readonly run: () => void;
}

/** What a board window hands to its content. */
export interface WindowControls {
  /** Attach to the title bar or grip: dragging it moves the window. */
  readonly dragHandle: Attachment<HTMLElement>;
  /** Moves the window by whole grid cells (keyboard moves) and saves it. */
  readonly nudge: (cellsX: number, cellsY: number) => void;
  /** True while the window is being moved. */
  readonly dragging: boolean;
  /** The window last clicked or focused; its scrollable content takes the wheel. */
  readonly active: boolean;
}

/** A file on its way to the server, for its chip. */
export interface ChipUpload {
  /** Share sent, from 0 to 1. */
  readonly progress: number;
  /** Why it failed; null while it uploads. */
  readonly error: string | null;
}

/**
 * A zoomed-out window on a large screen: its read-only preview, laid out larger, covers the
 * window, and the whole surface moves it or zooms to it.
 */
export interface WindowCard {
  /** Accessible name of the surface. */
  readonly label: string;
  /** How much larger the preview lays out its content (`overviewScale`). */
  readonly scale: number;
  readonly content: Snippet<[WindowControls]>;
  /** Replaces the preview when the board is too far out for any content. */
  readonly title: WindowTitle | null;
}

export interface WindowTitle {
  readonly icon: IconComponent;
  readonly title: string;
  /** A note's colour; null for the surface colour. */
  readonly background: string | null;
}

/** A board item as a chip shows it, with its kind's icon. */
export interface ItemChipView extends ItemChip {
  readonly icon: IconComponent;
  /** Present until the file the item shows has been uploaded. */
  readonly upload?: ChipUpload | undefined;
}

/** Everything a chat shows about one agent; built by the page from the stores. */
export interface AgentChatData {
  readonly agent: Agent;
  readonly entries: readonly AgentEntry[];
  /** Text streaming into an entry that is not stored yet. */
  readonly delta: LiveDelta | null;
  /** Composer text not sent yet. */
  readonly draft: string;
  /** Board items attached to the draft. */
  readonly attachments: readonly ItemChipView[];
  /** The chip for an item attached to a message in the transcript. */
  readonly sentChip: (attached: AttachedItem) => ItemChipView;
  /** The chip for an item a turn created or changed with the board tools. */
  readonly writtenChip: (written: WrittenItem) => ItemChipView;
  /** Messages sent from this device that the server has not echoed yet. */
  readonly outbox: readonly OutgoingMessage[];
  /** The transcript has been fetched. */
  readonly loaded: boolean;
  /** Last failed command, until dismissed. */
  readonly error: string | null;
  /** What the agent is doing, as the user should see it at a glance. */
  readonly activity: AgentActivity;
  readonly models: readonly ModelOption[];
  readonly accounts: readonly Account[];
  /** Plan usage of an account here (`null`: the active one); null without a reading. */
  readonly planUsage: (account: string | null) => PlanUsage | null;
  /** Title of another agent, for "from <title>" on the messages it sent. */
  readonly agentTitle: (id: AgentId) => string | null;
  /** When an idle chat counts as cold and offers to pick up in a new chat. */
  readonly coldLimits: ColdLimits;
  /** Slash commands and skills the composer completes; empty until fetched. */
  readonly commands: readonly SlashCommand[];
}

/** An account's latest plan usage reading, from any machine where the account is. */
export interface PlanUsage {
  reading: QuotaReading;
  /** The machine that took it, when not the agent's own. */
  from: string | null;
}

/** What a chat can ask for; the page turns each into a store action. */
export interface AgentChatActions {
  /** The chat is on screen: fetch its transcript if needed. */
  readonly onLoad: () => void;
  readonly onConfigure: (patch: Partial<AgentConfigFields>) => void;
  readonly onDraft: (text: string) => void;
  /** A slash command is being typed: fetch the list. */
  readonly onNeedCommands: () => void;
  /** Plan usage is shown: read it if it is old. */
  readonly onNeedQuota: () => void;
  /** Sends the text with the draft's attachments. */
  readonly onSend: (text: string) => void;
  /**
   * Opens a new chat beside this one and sends it the draft (text and attachments) with a digest
   * of this chat.
   */
  readonly onPickUp: () => void;
  /** Asks the agent for a handoff turn now, whatever its context size. */
  readonly onHandOff: () => void;
  readonly onDetach: (itemId: ItemId) => void;
  /** Uploads the files, each shown in a new file window, and attaches them to the draft. */
  readonly onAttachFiles: (files: readonly File[]) => void;
  readonly onRetryUpload: (itemId: ItemId) => void;
  /** Focuses the item's window on the board. */
  readonly onOpenItem: (itemId: ItemId) => void;
  /** The file a link in the transcript names, resolved against the project; null when the text is not a file here. */
  readonly linkFile: (text: string) => FileRef | null;
  /** Shows the file in a file window (full screen on small screens). */
  readonly onOpenFile: (ref: FileRef) => void;
  readonly onRetry: (messageId: MessageId) => void;
  /** Loads the entries of the sub-agent run that a tool call started. */
  readonly loadStepEntries: (toolUseId: string) => Promise<readonly AgentEntry[]>;
  readonly onStop: () => void;
  readonly onDecide: (requestId: PermissionRequestId, decision: 'allow' | 'deny') => void;
  readonly onDismissError: () => void;
}

/** An ask as its card in the chat shows it. */
export interface AskView {
  readonly id: AskId;
  readonly kind: AskKind;
  readonly text: string;
  readonly options: readonly AskLineOption[];
  readonly defaultOptionId: string | null;
  readonly blocking: boolean;
  /** What the agent does meanwhile, for a non-blocking ask. */
  readonly whileWaiting: string | null;
  /** Null while open. */
  readonly answer: AskAnswer | null;
  /** The text of a free answer not sent yet. */
  readonly draft: string;
}

/**
 * What a task session's chat adds to the transcript: asks to answer where they were asked,
 * protocol lines that name tasks and cards, and the context rail to open things in. Built by
 * the page over the stores.
 */
export interface TranscriptTaskView {
  /** The ask a call opened, null when it is not known here. */
  readonly ask: (id: AskId) => AskView | null;
  /** An open approval ask stands for the permission request (same id). */
  readonly asksFor: (requestId: PermissionRequestId) => boolean;
  readonly onAskDraft: (id: AskId, text: string) => void;
  readonly onAnswer: (id: AskId, answer: AskAnswer) => void;
  /** "MB-162" for a task of this project; null when unknown. */
  readonly taskKey: (id: TaskId) => string | null;
  readonly cardChip: (card: ReportedCard) => ItemChipView;
  /** The one line the task packet shows as: a handoff from the session before, or the start. */
  readonly packetLine: string;
  /** Opens a card, file range or sub-agent run in the context rail; absent without a rail. */
  readonly onOpenInRail?: OpenInRail | undefined;
  /** Opens a sub-agent run of the session in the context rail; absent without a rail. */
  readonly onOpenStep?: ((toolUseId: string) => void) | undefined;
}

/**
 * A project's files as its file windows and the Files tab show them; built by the page over
 * the stores, so every read is live.
 */
export interface ProjectFilesData {
  /** What `path` is: a folder, or a file with its content. */
  file(path: string): Loadable<FileShown>;
  /** Folder listings read so far: folders first, then files. */
  readonly listings: ReadonlyMap<string, readonly FileEntry[]>;
  /** Folders whose last listing failed, with why. */
  readonly listErrors: ReadonlyMap<string, string>;
  /** Every file path of the project, for quick open; null until read. */
  readonly allFiles: AllFilesResponse | null;
  /** Lines of the project's files holding `query` as typed, once `onSearch` asked for them. */
  textSearch(query: string, caseSensitive: boolean): Loadable<SearchFilesResponse>;
  /** Where an image's or PDF's bytes load from. */
  rawUrl(path: string): string;
  /** The working tree's git changes against `HEAD`; null until read. */
  readonly changes: DiffFilesResponse | null;
  /** One file's working-tree diff against `HEAD`. */
  changeDiff(path: string): Loadable<DiffFileResponse>;
}

/** What file windows and the Files tab can ask for; the page turns each into a store action. */
export interface ProjectFilesActions {
  /** Reads `path` (again). */
  readonly onLoad: (path: string) => void;
  /** Reads `path` again if it changed on disk, and then the git changes. */
  readonly onCheck: (path: string) => void;
  /** Lists a folder (again). */
  readonly onList: (folder: string) => void;
  /** The file names are needed: read them unless the last answer is recent. */
  readonly onNeedAllFiles: () => void;
  /** Searches the project's text; call the returned function once the results are not shown. */
  readonly onSearch: (query: string, caseSensitive: boolean) => () => void;
  /** Reads the git changes, at most every few seconds. */
  readonly onNeedChanges: () => void;
  /** Reads a file's working-tree diff (again). */
  readonly onLoadChangeDiff: (path: string) => void;
}

/** What a diff window shows for its comparison and file; built by the page over the store. */
export interface DiffWindowView {
  /** The changed files. */
  readonly list: Loadable<DiffFilesResponse>;
  /** The open file's diff; null when no file is open. */
  readonly detail: Loadable<DiffFileResponse> | null;
  /** Local branches, most recent first; empty until read. */
  readonly branches: readonly GitBranch[];
}

export interface SettingsSectionView {
  readonly id: string;
  readonly label: string;
  readonly icon: Component;
}

/** A hit inside a history search result. */
export interface HistoryHitView {
  /** The hit's chunk reference. */
  readonly key: string;
  /** `Explore subagent` when the hit is in a subagent's transcript; null in the main one. */
  readonly agent: string | null;
  readonly runs: readonly TextRun[];
}

/** One conversation among history search results, with its hits. */
export interface HistoryGroupView {
  readonly key: string;
  readonly title: string;
  /** Project name, account, date and (with several machines) the machine, as short facts. */
  readonly facts: readonly string[];
  readonly hits: readonly HistoryHitView[];
}

/** A conversation in the history's recent list. */
export interface HistoryConversationView {
  readonly key: string;
  readonly title: string;
  readonly facts: readonly string[];
}

/** One message in the reader. */
export interface HistoryMessageView {
  /** null: the start of a message cut at the chunk before, whose writer is unknown. */
  readonly role: HistoryRole | null;
  readonly label: string;
  /** Continues the message before it, which may be in the chunk before. */
  readonly cont: boolean;
  readonly text: string;
}

/** One chunk in the reader. */
export interface HistoryChunkView {
  readonly seq: number;
  readonly time: string;
  readonly messages: readonly HistoryMessageView[];
  /** Tool calls made from this chunk, as `Bash ×3`. */
  readonly tools: readonly string[];
  /** The chunk the reader was opened at. */
  readonly hit: boolean;
  readonly selected: boolean;
}

/** A link from the reader's header to another conversation. */
export interface HistoryLinkView {
  readonly key: string;
  readonly label: string;
  readonly detail: string;
  /** Absent when the index lacks it, so it cannot be opened. */
  readonly onOpen?: (() => void) | undefined;
}

/** The reader's header. */
export interface HistoryHeaderView {
  readonly title: string;
  /** Project, account(s), machine, branch, as short facts. */
  readonly facts: readonly string[];
  /** Label and value pairs: dates, turns, tokens, models, compactions. */
  readonly stats: readonly { readonly label: string; readonly value: string }[];
  readonly earlier: readonly HistoryLinkView[];
  readonly later: readonly HistoryLinkView[];
  readonly subagents: readonly HistoryLinkView[];
  /** For a subagent: its main conversation. */
  readonly parent: HistoryLinkView | null;
  /** The transcript file is gone; the index keeps its text. */
  readonly missing: boolean;
}

/** A row of a usage breakdown. */
export interface UsageRowView {
  readonly key: string;
  readonly name: string;
  /** A second line: a subagent type's models, a conversation's project and date. */
  readonly detail: string | null;
  readonly tokens: string;
  readonly cost: string;
  /** Of the largest row in its list, 0 to 1, by the measure shown. */
  readonly share: number;
  /** Set when the row opens something, such as a conversation in the reader. */
  readonly onOpen?: (() => void) | undefined;
}

/** A list of usage rows under a heading. */
export interface UsageSectionView {
  readonly key: string;
  readonly title: string;
  /** Names the first column, e.g. `model`. */
  readonly column: string;
  /** Beside the title, such as the subagents' total. */
  readonly summary: string | null;
  readonly rows: readonly UsageRowView[];
}

/** A headline number. */
export interface UsageTileView {
  readonly label: string;
  readonly value: string;
  readonly detail: string;
}

/** One bar of the usage chart. */
export interface UsageBarView {
  readonly key: string;
  /** The day or week, as the axis and the readout name it. */
  readonly label: string;
  /** One value per series, bottom first. */
  readonly parts: readonly number[];
  readonly total: number;
  /** The bar's numbers in words, for the readout and screen readers. */
  readonly readout: string;
}

export interface UsageChartView {
  readonly series: readonly string[];
  readonly bars: readonly UsageBarView[];
  /** The top of the scale, formatted. */
  readonly max: string;
  /** Its heading, e.g. `API-equiv. per day`. */
  readonly title: string;
  /** What it shows, for screen readers: the heading, the stacking and the span. */
  readonly label: string;
}

/** A task or chat as the side nav lists it. */
export interface NavItemView {
  /** `navKey`: unique across tasks and chats. */
  readonly id: string;
  readonly ref: BoardSlotRef;
  readonly projectId: ProjectId;
  readonly projectKey: string;
  readonly color: ProjectColor;
  /** The task's number; null for a chat. */
  readonly number: number | null;
  readonly title: string;
  readonly status: TaskStatus;
  /** A report the owner has not opened. */
  readonly unread: boolean;
  /** On the board. */
  readonly pinned: boolean;
}

/** A match of the side nav's search: a task or chat as a row, or a card of a task. */
export type SearchResultView =
  | {
      readonly kind: 'row';
      /** `navKey` of the task or chat. */
      readonly id: string;
      readonly item: NavItemView;
      /** Where the text matched, from the server; empty for a match of the key or title. */
      readonly snippet: string;
    }
  | {
      readonly kind: 'card';
      /** `card:` and the card's id. */
      readonly id: string;
      readonly cardId: ItemId;
      readonly taskId: TaskId;
      readonly projectKey: string;
      readonly color: ProjectColor;
      /** The task's number. */
      readonly number: number | null;
      readonly title: string;
      readonly snippet: string;
    };

/** A board tile: a nav row with what the tile shows besides. */
export interface TaskTileView extends NavItemView {
  readonly starred: boolean;
  /** A task's state, or a to-do's note, as plain text; empty when there is none. */
  readonly body: string;
  /** Open sub-tasks. */
  readonly subtasks: number;
  /** Why the task stalled, e.g. "no report"; null unless it is stalled. */
  readonly stall: string | null;
  /** The task began as a chat that was made into it. */
  readonly startedAsChat: boolean;
  /** A chat's last activity, e.g. "5 min ago"; null for tasks. */
  readonly age: string | null;
}

/**
 * A filled board slot. `tile` is null while what it holds is not known here (its machine's
 * feed has not come, or it is no longer listed).
 */
export interface BoardTileSlot {
  /** `navKey` of what the slot holds. */
  readonly id: string;
  readonly index: number;
  readonly ref: BoardSlotRef;
  readonly tile: TaskTileView | null;
}

/** A project as a filter chip. */
export interface ProjectChipView {
  readonly id: ProjectId;
  readonly key: string;
  readonly color: ProjectColor;
  /** The folder name, for the chip's tooltip. */
  readonly label: string;
}

/** Who closed a task, as the Closed filter groups them. */
export type ClosedBy = 'owner' | 'agent' | 'plugin';

/** A closed task as the Closed list shows it. */
export interface ClosedTaskView {
  readonly id: TaskId;
  readonly projectKey: string;
  readonly color: ProjectColor;
  readonly number: number;
  readonly title: string;
  readonly outcome: 'done' | 'dropped';
  readonly closedBy: ClosedBy;
  /** E.g. "3 h ago". */
  readonly closedAgo: string;
  readonly summary: string;
  /** How many cards were given as evidence. */
  readonly evidence: number;
}

export type { OpenInRail, RailTarget };

/** A task's note as the context rail shows it. */
export interface RailNoteView {
  readonly id: ItemId;
  readonly text: string;
  /** The task's first note. */
  readonly brief: boolean;
  /** Who changed it last: "You", "Session 2". */
  readonly who: string;
  /** "3 h ago". */
  readonly when: string;
}

/** A sub-task or dependency row in the context rail. */
export interface RailTaskRow {
  readonly id: TaskId;
  readonly projectKey: string;
  readonly color: ProjectColor;
  readonly number: number;
  readonly title: string;
  readonly status: TaskStatus;
  readonly unread: boolean;
  /** How deep it sits under the shown task; 0 for a direct sub-task. */
  readonly depth: number;
}

/** A card in the context rail's list. */
export interface RailCardRow {
  readonly id: ItemId;
  readonly kind: ItemKind;
  readonly title: string;
  /** "3h". */
  readonly age: string;
  /** 1 for a card that replaces none. */
  readonly version: number;
}

/** A session of the task in the rail's Chats list. */
export interface RailSessionRow {
  readonly id: AgentId;
  /** "Session 2 · Opus · implementer". */
  readonly label: string;
  /** "this conversation", "ended 3 h ago". */
  readonly detail: string;
  /** The session the chat column shows. */
  readonly live: boolean;
}

/** A line of the task's journal. */
export interface RailJournalLine {
  readonly id: string;
  /** "10:42", "Mon 10:42". */
  readonly at: string;
  readonly who: string;
  readonly text: string;
}

/** Everything the context rail's overview shows; built by the page over the stores. */
export interface ContextRailView {
  readonly notes: readonly RailNoteView[];
  /** The note the owner just added, which opens in the editor. */
  readonly newNoteId: ItemId | null;
  readonly status: TaskStatus;
  /** Why it stalled, when it did. */
  readonly stall: string | null;
  /** "updated 3 h ago". */
  readonly updated: string;
  /** The agent's last report. */
  readonly state: string;
  readonly open: boolean;
  /** No session yet. */
  readonly todo: boolean;
  /** Its first session is on its way to the server. */
  readonly starting: boolean;
  readonly starred: boolean;
  readonly ownerReview: boolean;
  /** A live session that can be asked for a handoff now. */
  readonly canHandOff: boolean;
  readonly subTasks: readonly RailTaskRow[];
  readonly agentSubTasks: readonly RailTaskRow[];
  readonly cards: readonly RailCardRow[];
  readonly dependencies: readonly RailTaskRow[];
  readonly sessions: readonly RailSessionRow[];
  /** Newest first. */
  readonly journal: readonly RailJournalLine[];
  /** The task's cards, sessions and journal have not been read yet. */
  readonly loading: boolean;
}

export interface ContextRailActions {
  readonly onNoteText: (id: ItemId, text: string) => void;
  readonly onNoteCommit: (id: ItemId) => void;
  readonly onAddNote: () => void;
  readonly onStart: () => void;
  readonly onClose: (outcome: 'done' | 'dropped', summary: string) => void;
  readonly onStar: (starred: boolean) => void;
  readonly onOwnerReview: (ownerReview: boolean) => void;
  readonly onHandOff: () => void;
  readonly onOpen: OpenInRail;
}
