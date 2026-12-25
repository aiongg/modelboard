import type { RunChoice, RunView } from '../lib/core/runChoice.ts';
import type { LucideProps } from '@lucide/svelte';
import type { ApprovalText } from '../lib/core/askText.ts';
import type { TextRun } from '../lib/core/history.ts';
import type { NavPinDrop } from '../lib/core/navPins.ts';
import type { WorkStat } from '../lib/core/projectTree.ts';
import type {
  Account,
  QuotaReading,
  AllFilesResponse,
  SearchFilesResponse,
  Agent,
  AgentConfigFields,
  AgentEntry,
  AgentId,
  AskAnswer,
  AskId,
  DiffFileResponse,
  DiffFilesResponse,
  EntryId,
  FileEntry,
  GitBranch,
  HistoryRole,
  ItemId,
  MachineId,
  MessageId,
  ModelOption,
  PermissionRequestId,
  QuestionAnswers,
  SlashCommand,
  BoardSlotRef,
  FolderId,
  ProjectColor,
  ProjectId,
  ItemKind,
  NoteColor,
  TaskId,
  TaskStatus,
} from '@modelboard/shared';
import type { Component, Snippet } from 'svelte';
import type { Attachment } from 'svelte/attachments';
import type { ContextGroupId } from '../lib/core/activeAgents.ts';
import type { AgentActivity } from '../lib/core/agentStatus.ts';
import type { WrittenItem } from '../lib/core/boardWrites.ts';
import type { FileRef } from '../lib/core/fileRefs.ts';
import type { ItemChip } from '../lib/core/itemChips.ts';
import type { Loadable } from '../lib/core/loadable.ts';
import type { StatusState } from '../lib/core/statusState.ts';
import type { FileShown } from '../lib/state/filesStore.svelte.ts';
import type { ColdLimits } from '../lib/core/pickup.ts';
import type { OpenInRail, RailTarget } from '../lib/core/railStack.ts';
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
  /** The row's full name, for its tooltip and screen readers, when `label` is a short form. */
  description?: string | undefined;
  icon: IconComponent;
  /** Secondary text at the row's end, e.g. the current choice. */
  detail?: string | undefined;
  /** Marks the row with a warning dot; the text is its tooltip. */
  warning?: string | undefined;
  /** Why the row cannot be used now: it shows the reason and does nothing. */
  disabled?: string | undefined;
  /** Replaces the rows, under a Back row; `close` shuts the menu after a pick. */
  submenu?: Snippet<[close: () => void]> | undefined;
  /** Runs after the menu has closed. */
  onSelect?: (() => void) | undefined;
}

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

/** A computer a folder can be opened on: this instance or another machine. */
export interface MachineChoice {
  readonly id: string;
  readonly name: string;
  readonly online: boolean;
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

/** A board item as a chip shows it, with its kind's icon. */
export interface ItemChipView extends ItemChip {
  readonly icon: IconComponent;
  /** Present until the file the item shows has been uploaded. */
  readonly upload?: ChipUpload | undefined;
  /** An image resource's picture URL: the chat shows a thumbnail in place of the chip. */
  readonly image?: string | undefined;
}

/** Everything a chat shows about one agent; built by the page from the stores. */
export interface AgentChatData {
  readonly agent: Agent;
  readonly entries: readonly AgentEntry[];
  /** Text streaming into an entry that is not stored yet. */
  readonly delta: LiveDelta | null;
  /** Composer text not sent yet. */
  readonly draft: string;
  /** How quotes of the agent's replies name it: its task's key, else its title. */
  readonly quoteName: string;
  /** Board items attached to the draft. */
  readonly attachments: readonly ItemChipView[];
  /** The chip for an item attached to a message in the transcript. */
  readonly sentChip: (attached: AttachedItem) => ItemChipView;
  /** The chip for a resource a turn created or changed; null leaves it out. */
  readonly writtenChip: (written: WrittenItem) => ItemChipView | null;
  /** The URL of a project file, for pictures in the transcript. */
  readonly imageUrl: (path: string) => string;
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
  /** Why the model and account can't be changed now, e.g. "m2 is offline"; null when they can. */
  readonly configBlocked: string | null;
  /** The model and effort for the next message: a choice not sent yet, else the applied ones. */
  readonly run: RunView;
  /** Plan usage of an account here (`null`: the active one); null without a reading. */
  readonly planUsage: (account: string | null) => PlanUsage | null;
  /** Title of another agent, for "from <title>" on the messages it sent. */
  readonly agentTitle: (id: AgentId) => string | null;
  /** When an idle chat counts as cold and offers to pick up in a new chat. */
  readonly coldLimits: ColdLimits;
  /** Slash commands and skills the composer completes; empty until fetched. */
  readonly commands: readonly SlashCommand[];
  /** The chat this one was forked from, by its title now; null when it is no fork. */
  readonly forkedFrom: { readonly title: string } | null;
  /** The choices not sent yet for an `AskUserQuestion` request, as a draft. */
  readonly questionDraft: (requestId: PermissionRequestId) => string;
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
  /** Chooses the model and effort the next message goes with. */
  readonly onChooseRun: (choice: RunChoice) => void;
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
  /** Takes back a handoff request that failed to send. */
  readonly onDiscard: (messageId: MessageId) => void;
  /** Opens a new chat with this one's conversation before the owner's message `entryId`. */
  readonly onFork: (entryId: EntryId) => void;
  /** Opens the chat this one was forked from at the message it was forked before. */
  readonly onOpenForkedFrom: () => void;
  /**
   * Drops the owner's message `entryId` and everything after it from the conversation, and puts
   * the message back in the composer.
   */
  readonly onRewind: (entryId: EntryId) => void;
  /** Loads the entries of the sub-agent run that a tool call started. */
  readonly loadStepEntries: (toolUseId: string) => Promise<readonly AgentEntry[]>;
  readonly onStop: () => void;
  readonly onDecide: (requestId: PermissionRequestId, decision: 'allow' | 'deny') => void;
  readonly onQuestionDraft: (requestId: PermissionRequestId, draft: string) => void;
  /** Lets an `AskUserQuestion` call go on with the owner's answers. */
  readonly onAnswerQuestion: (requestId: PermissionRequestId, answers: QuestionAnswers) => void;
  readonly onDismissError: () => void;
}

/** Answering an `AskUserQuestion` request in the transcript. */
export interface TranscriptQuestions {
  readonly draft: (requestId: PermissionRequestId) => string;
  readonly onDraft: (requestId: PermissionRequestId, draft: string) => void;
  readonly onAnswer: (requestId: PermissionRequestId, answers: QuestionAnswers) => void;
}

/**
 * What a task session's chat adds to the transcript: approvals answered through their asks,
 * and the context rail to open things in. Built by the page over the stores.
 */
export interface TranscriptTaskView {
  /** An open approval ask stands for the permission request (same id). */
  readonly asksFor: (requestId: PermissionRequestId) => boolean;
  readonly onAnswer: (id: AskId, answer: AskAnswer) => void;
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
  /** Where the browser downloads any file from, as an attachment. */
  downloadUrl(path: string): string;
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
  /** The day, week or hour, as the axis names it. */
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

/** A prompt of a sub-task, as the strip above its parent's composer shows it. */
export interface WaitingPromptView extends ApprovalText {
  readonly id: AskId;
  readonly projectKey: string;
  readonly color: ProjectColor;
  readonly path: string;
  readonly title: string;
  /** A question for the owner, answered in its own chat. */
  readonly question: boolean;
}

/** A task or chat as the side nav lists it. */
export interface NavItemView {
  /** `navKey`: unique across tasks and chats. */
  readonly id: string;
  readonly ref: BoardSlotRef;
  /** The project that stands for the task's group, whose key and colour it shows. */
  readonly projectId: ProjectId;
  readonly projectKey: string;
  readonly color: ProjectColor;
  /** The machine it runs on, when not this instance. */
  readonly machineName: string | null;
  /** The task's path after the project key; null for a chat. */
  readonly path: string | null;
  readonly title: string;
  readonly status: TaskStatus;
  /** On the board. */
  readonly pinned: boolean;
  /** ISO time of the last activity, as Recent orders by. */
  readonly activityAt: string;
  /** Made outside the shown group and not opened since: marked "New". */
  readonly isNew?: boolean;
}

/** A project in the side nav's tree: its row, and its open tasks and chats, newest first. */
export interface NavProjectView {
  readonly kind: 'project';
  /** `p:` and the project's id: what its open state is kept under. */
  readonly key: string;
  readonly projectId: ProjectId;
  readonly projectKey: string;
  readonly color: ProjectColor;
  readonly name: string;
  /** The machine it runs on, when not this instance. */
  readonly machineName: string | null;
  readonly stat: WorkStat;
  readonly items: readonly NavItemView[];
  /** What shows before "Show all": `recentItems` of `items`. */
  readonly recent: readonly NavItemView[];
}

/** A row of the side nav's project tree. */
export type NavTreeView =
  | {
      readonly kind: 'folder';
      readonly key: string;
      readonly name: string;
      /** The projects in no folder. */
      readonly ungrouped: boolean;
      readonly stat: WorkStat;
      readonly children: readonly NavTreeView[];
    }
  | NavProjectView
  | {
      /** The projects of one folder with nothing open. */
      readonly kind: 'quiet';
      readonly key: string;
      readonly projects: readonly NavProjectView[];
    };

/** A choice of the group switcher. */
export interface GroupOptionView {
  /** `all`, or a top-level folder's id. */
  readonly id: string;
  readonly name: string;
}

/** A row of Edit groups: a folder with what it holds, or a project. */
export type GroupNodeView =
  | {
      readonly kind: 'folder';
      readonly id: FolderId;
      readonly name: string;
      readonly children: readonly GroupNodeView[];
    }
  | {
      readonly kind: 'project';
      /** The project the folder tree holds: what a move names. */
      readonly id: ProjectId;
      readonly projectKey: string;
      readonly color: ProjectColor;
      readonly name: string;
      /** Another machine's project: that machine's name. */
      readonly machineName: string | null;
      /** The folder it is in; null for an ungrouped one. */
      readonly folderId: FolderId | null;
    };

/** A side nav row being dragged. */
export interface NavPinDragView {
  /** `navKey` of the dragged row. */
  readonly dragged: string;
  /** Where it would land; null where a drop changes nothing. */
  readonly drop: NavPinDrop | null;
}

/**
 * What the side nav's rows do besides opening: swipes, the long-press or right-click menu, the
 * hover buttons and the keys of a focused row. Each action shows a notice with Undo.
 */
export interface NavRowActions {
  /** Pins the row's item, or unpins it. */
  readonly pin: (item: NavItemView) => void;
  /** Done for a task; Close for a chat without a task. */
  readonly close: (item: NavItemView) => void;
  /** Drops a task. */
  readonly drop: (item: NavItemView) => void;
  /** Opens the row's menu: at `at` (a right-click), else under the row element `row`. */
  readonly openMenu: (
    item: NavItemView,
    row: HTMLElement,
    at: { readonly x: number; readonly y: number } | null,
  ) => void;
}

/** A side nav row's open menu. */
export interface NavRowMenuView {
  readonly item: NavItemView;
  /** The row it belongs to, shown raised above the scrim. */
  readonly row: HTMLElement;
  /** Where its top left corner goes, in viewport pixels, before it is kept on screen. */
  readonly x: number;
  readonly y: number;
  /** The top of the row: the menu goes above it when there is no room below. */
  readonly rowTop: number;
}

/** A match of the side nav's search: a task or chat as a row, a card of a task, or a passage of an earlier conversation. */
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
      /** The task's path after the project key; null for a chat. */
      readonly path: string | null;
      readonly title: string;
      readonly snippet: string;
    }
  | {
      readonly kind: 'passage';
      /** `passage:` and where it is. */
      readonly id: string;
      readonly machine: MachineId | null;
      /** The conversation the history reader opens, at `seq`. */
      readonly conversationId: string;
      readonly seq: number;
      /** The conversation's title. */
      readonly title: string;
      /** The passage, split at the matched words. */
      readonly runs: readonly TextRun[];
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

/** A filled board slot whose task or chat is known here. */
export interface LoadedTileSlot extends BoardTileSlot {
  readonly tile: TaskTileView;
}

/** A project in the project filter. */
/** A folder of the new chat screen's project, which the chat can work in. */
export interface NewChatFolderView {
  readonly id: ProjectId;
  /** `~/…` on its own machine. */
  readonly path: string;
  /** The machine's name; null for this computer. */
  readonly machine: string | null;
}

export interface ProjectOptionView {
  readonly id: ProjectId;
  readonly key: string;
  readonly color: ProjectColor;
  /** The folder name. */
  readonly name: string;
  readonly lastOpenedAt: string;
}

/** Who closed a task, as the Closed filter groups them. */
export type ClosedBy = 'owner' | 'agent' | 'plugin';

/** A closed task as the Closed list shows it. */
export interface ClosedTaskView {
  readonly id: TaskId;
  readonly projectKey: string;
  readonly color: ProjectColor;
  readonly path: string;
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
  /** Who changed it last: "You", a chat's title. */
  readonly who: string;
  /** "2h". */
  readonly when: string;
  readonly color: NoteColor;
  /** Listed first among the task's resources. */
  readonly pinned: boolean;
  /** Opens in the editor, e.g. a note just added. */
  readonly edit: boolean;
  /** Read-only: the brief, once the task's first session started from it. */
  readonly locked: boolean;
}

/** A sub-task row in the context rail. */
export interface RailTaskRow {
  readonly id: TaskId;
  readonly projectKey: string;
  readonly color: ProjectColor;
  readonly path: string;
  readonly title: string;
  readonly status: TaskStatus;
  /** How deep it sits under the shown task; 0 for a direct sub-task. */
  readonly depth: number;
  /** "3h": since it last changed. */
  readonly age: string;
}

/** A note, file, link or other card in the rail's "Resources". */
export interface RailCardRow {
  readonly id: ItemId;
  readonly kind: ItemKind;
  readonly title: string;
  /** "3h". */
  readonly age: string;
  /** 1 for a card that replaces none. */
  readonly version: number;
  /** The picture an image card or image file shows in its row; absent for other cards. */
  readonly image?: string | undefined;
  /** A note's colour, shown as a swatch in place of the kind's icon. */
  readonly color?: NoteColor | undefined;
}

/** A chat of the task in the rail's Chats list. */
export interface RailChatRow {
  readonly id: AgentId;
  readonly title: string;
  readonly state: StatusState;
  /** The state's label, e.g. naming the background jobs it waits for. */
  readonly label: string;
  /** Since its last activity: "5m". */
  readonly age: string;
  /** The chat the middle column shows. */
  readonly current: boolean;
}

/** Everything the context rail's overview shows; built by the page over the stores. */
/** The "Needs you" section. */
export interface RailCatchupView {
  /** Markdown; '' while nothing wrote it yet (the section then has only its header row). */
  readonly text: string;
  /** "10 min ago"; null while there is no text. */
  readonly updated: string | null;
  /** A refresh runs: the request is in flight, or the host is rewriting the text. */
  readonly refreshing: boolean;
  /** A short secondary line under the header: "Nothing new since the last refresh", or why a refresh failed. */
  readonly note: string | null;
  /** `note` is an error. */
  readonly failed: boolean;
}

export interface ContextRailView {
  /** Absent when the task has no catch-up text and no chats. */
  readonly catchup: RailCatchupView | null;
  /** The note the owner just added, which opens in the editor. */
  readonly newNoteId: ItemId | null;
  /** The task is open: chats and sub-tasks can be added. */
  readonly open: boolean;
  /** Open sub-tasks, in order. */
  readonly subTasks: readonly RailTaskRow[];
  /** Finished sub-tasks, folded under "N done". */
  readonly doneSubTasks: readonly RailTaskRow[];
  /** Open chats, latest activity first. */
  readonly chats: readonly RailChatRow[];
  /** Chats that handed off or were closed, latest first. */
  readonly closedChats: readonly RailChatRow[];
  /** How many handoffs the task's chats wrote. */
  readonly handoffs: number;
  /** Every note and card of the task, titles only. */
  readonly items: readonly RailCardRow[];
  /** The task's cards and sessions have not been read yet. */
  readonly loading: boolean;
}

export interface ContextRailActions {
  /** Asks for a fresh catch-up. */
  readonly onRefreshCatchup: () => void;
  /** Resolves a task key in the catch-up text; null when the task is not known here. */
  readonly linkTask: (key: string) => TaskId | null;
  /** Adds an empty note to the task and opens it for typing. */
  readonly onAddNote: () => void;
  /** Adds a sub-task with this title. */
  readonly onAddSubTask: (title: string) => void;
  /** Shows the chat in the middle column. */
  readonly onOpenChat: (id: AgentId) => void;
  /** Closes an open chat of the task: it moves to the closed group and its agent stops. */
  readonly onCloseChat: (id: AgentId) => void;
  /** Shows the composer that starts a new chat on the task. */
  readonly onNewChat: () => void;
  readonly onOpen: OpenInRail;
}

/** An open task a new chat can go on. */
export interface NewChatTaskView {
  readonly id: TaskId;
  readonly projectKey: string;
  readonly color: ProjectColor;
  readonly path: string;
  readonly title: string;
}

/** An agent on the Agents screen. */
export interface ActiveAgentView {
  readonly id: AgentId;
  /** Null for a project this page does not know. */
  readonly projectKey: string | null;
  readonly color: ProjectColor;
  /** The task's path after the project key; null for a chat. */
  readonly path: string | null;
  readonly title: string;
  readonly state: StatusState;
  /** The state in words, with the jobs that run. */
  readonly stateText: string;
  /** Context size, e.g. "438k"; null before the agent has reported one. */
  readonly size: string | null;
  /** Share of the agent's window in use, 0 to 1. */
  readonly used: number;
  /** Where the marks fall on the bar, 0 to 1. */
  readonly reminderAt: number | null;
  readonly limitAt: number;
  /** The agent's window, when it is not the one the scale shows, e.g. "200k window". */
  readonly window: string | null;
  /** The computer it runs on; null while only one is linked. */
  readonly machine: string | null;
  readonly offline: boolean;
  /** ISO time it last did something; null: now. */
  readonly activeAt: string | null;
  readonly model: string;
  readonly account: string;
  /** `offer`: the button; null: nothing to show. */
  readonly handoff: 'offer' | 'asked' | 'done' | 'failed' | null;
}

export interface ActiveAgentGroupView {
  readonly id: ContextGroupId;
  readonly name: string;
  /** Which agents are in it, e.g. "over 500k"; '' when the name says it. */
  readonly rule: string;
  readonly folded: boolean;
  readonly agents: readonly ActiveAgentView[];
}

/** A label over the bars, at 0 to 1 of their width. */
export interface ContextScaleLabel {
  readonly text: string;
  readonly at: number;
}
