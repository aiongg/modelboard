import {
  catchupHead,
  byRecentActivity,
  DEFAULT_AGENT_TITLE,
  DEFAULT_TASK_TITLE,
  isTaskUnread,
  newAgentId,
  newItemId,
  newTaskEventId,
  newMessageId,
  newTaskId,
  TASK_TITLE_MAX,
  type AccountRef,
  type AccountSwitchPlan,
  type AccountSwitchResponse,
  type Agent,
  type AgentId,
  type Ask,
  type BoardId,
  type BoardItem,
  type CloseOutcome,
  type CloseTaskInput,
  type FeedAgent,
  type ItemId,
  type NoteData,
  type NoteItem,
  type ProjectId,
  type StartTaskSessionInput,
  type Task,
  type TaskBriefExcerpt,
  type TaskCatchup,
  type TaskCatchupHead,
  type TaskDetailResponse,
  type TaskEvent,
  type TaskFeedMessage,
  type TaskHandoff,
  type TaskId,
  type TaskStatus,
  type Timestamp,
  type UpdateTaskPatch,
} from '@modelboard/shared';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { nowTimestamp } from '../core/clock.ts';
import type { Loadable } from '../core/loadable.ts';
import { NOT_LOADED } from '../core/loadable.ts';
import {
  byId,
  chatStatus,
  EMPTY_FEED,
  groupBy,
  indexFeed,
  newestSession,
  reduceFeed,
  taskStatus,
  withAgent,
  withTask,
  type FeedState,
  type StatusSources,
} from '../core/taskFeed.ts';
import { cardsWithWrites, withCard } from '../core/taskRail.ts';
import { accountSwitchNotice } from '../core/accountSwitch.ts';
import {
  agentsWithWrites,
  tasksWithWrites,
  withAccountSwitches,
  type TaskWrite,
} from '../core/taskWrites.ts';
import { tasksWaitingBelow, waitingBelow, type WaitingPrompt } from '../core/waitingPrompts.ts';
import { errorMessage } from '../ports/errors.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import type { TaskGateway } from '../ports/taskGateway.ts';
import type { SaveQueue } from '../sync/saveQueue.ts';
import { TEXT_DEBOUNCE_MS } from '../sync/saveQueue.ts';
import type { PendingWrites } from './pendingWrites.svelte.ts';

/** How many "last opened here" times the device keeps. */
const OPENED_MAX = 300;

export interface TasksStoreDeps {
  readonly gateway: TaskGateway;
  readonly writes: PendingWrites;
  /** When each task or chat was last opened on this device, by `navKey`. */
  readonly opened: KeyedStorage<Timestamp>;
  /** The board writes queue, which carries card writes (notes added or edited in the rail). */
  readonly cards: Pick<SaveQueue, 'enqueue' | 'flush' | 'isPending' | 'pendingOps'>;
}

/** How long "Nothing new since the last refresh" stays up. */
const NOTHING_NEW_MS = 5000;

/** A short message over the shell: what just happened, and perhaps how to take it back. */
export interface TaskNotice {
  readonly id: number;
  readonly text: string;
  /** The notice's button; null for a message without one. */
  readonly undo: (() => void) | null;
  /** The button's text. */
  readonly actionLabel: string;
  /** Stays until dismissed. */
  readonly error: boolean;
}

/** The owner's refresh request: in flight, answered `nothing_new`, or failed. */
export interface CatchupAsk {
  readonly state: 'sending' | 'nothing_new' | 'failed';
}

/** A task or chat, as the side nav and the board name them. */
export const navKey = (kind: 'task' | 'chat', id: string): string => `${kind}:${id}`;

/**
 * Every project's open tasks and recent chats, from the hub's task feed, with the owner's writes
 * shown before the server confirms them. Statuses derive
 * from the tasks' sessions, asks, dependencies and sub-tasks.
 */
export class TasksStore {
  /** What the feed has said; null until its first snapshot. */
  #feed = $state.raw<FeedState | null>(null);
  readonly #details = new SvelteMap<TaskId, TaskDetailResponse>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- request bookkeeping, not state
  readonly #loading = new Map<TaskId, Promise<void>>();
  readonly #opened = new SvelteMap<string, Timestamp>();
  readonly #catchupAsks = new SvelteMap<TaskId, CatchupAsk>();
  /** The first line of each task's catch-up, where one is known. */
  readonly #catchupHeads = new SvelteMap<TaskId, string>();
  readonly #deps: TasksStoreDeps;

  /** Closed tasks, newest closure first, once `loadClosed` ran. */
  closed = $state.raw<Loadable<readonly Task[]>>(NOT_LOADED);

  readonly #merged = $derived(indexFeed(this.#feed ?? EMPTY_FEED));

  /** Every known task with the owner's pending writes applied, drafts included. */
  readonly #shown = $derived.by(() =>
    tasksWithWrites(this.#merged.tasks, this.#deps.writes.pending),
  );

  /** Open tasks of every project. */
  readonly open = $derived([...this.#shown.values()].filter((t) => t.lifecycle === 'open'));

  /** Every known agent, chats being made tasks already in theirs. */
  readonly #agents = $derived.by(() =>
    agentsWithWrites(this.#merged.agents, this.#deps.writes.pending),
  );

  readonly #sessions = $derived(groupBy(this.#agents.values(), (a) => a.taskId));

  readonly #openChildren = $derived(groupBy(this.open, (t) => t.parentId));

  /** Chats (agents without a task), newest activity first. */
  readonly chats = $derived(
    byRecentActivity([...this.#agents.values()].filter((a) => a.taskId === null)),
  );

  readonly #openById = $derived(byId<TaskId, Task>(this.open));

  readonly #waitingAbove = $derived(tasksWaitingBelow(this.#openById, this.#agents.values()));

  readonly #sources: StatusSources = {
    sessionsOf: (id) => this.#sessions.get(id) ?? [],
    dependsOn: (id) => this.#merged.dependsOn.get(id) ?? [],
    isClosed: (id) => {
      const task = this.#shown.get(id) ?? this.#merged.targets.get(id);
      return task !== undefined && task.lifecycle !== 'open';
    },
    openChildren: (id) => this.#openChildren.get(id)?.length ?? 0,
  };

  constructor(deps: TasksStoreDeps) {
    this.#deps = deps;
    for (const [key, at] of deps.opened.loadAll()) this.#opened.set(key, at);
  }

  /** Whether the feed has sent its first snapshot. */
  loaded(): boolean {
    return this.#feed !== null;
  }

  /** An open task from the feeds, else one whose detail is loaded (a closed or merged task). */
  task(id: TaskId): Task | undefined {
    return this.#shown.get(id) ?? this.detail(id)?.task;
  }

  agent(id: AgentId): FeedAgent | undefined {
    return this.#agents.get(id);
  }

  sessionsOf(id: TaskId): readonly FeedAgent[] {
    return this.#sources.sessionsOf(id);
  }

  /**
   * The task's newest open chat: the one its view shows unless another is chosen. The feed
   * carries no sessions of a closed task, so those come from the task's detail.
   */
  liveSession(id: TaskId): FeedAgent | undefined {
    return newestSession(this.sessionsOf(id)) ?? newestSession(this.detail(id)?.sessions ?? []);
  }

  /**
   * The task's status text: the first line of its catch-up, else (a task nothing wrote a
   * catch-up for) its state paragraph.
   */
  statusText(task: Pick<Task, 'id' | 'state'>): string {
    return this.#catchupHeads.get(task.id) ?? task.state;
  }

  brief(id: TaskId): TaskBriefExcerpt | undefined {
    return this.#merged.briefs.get(id);
  }

  openChildren(id: TaskId): number {
    return this.#sources.openChildren(id);
  }

  status(task: Task): TaskStatus {
    return taskStatus(task, this.#sources);
  }

  /** A session of one of its open sub-tasks, at any depth, waits on the owner. */
  waitsBelow(id: TaskId): boolean {
    return this.#waitingAbove.has(id);
  }

  /** What the task's open sub-tasks, at any depth, wait on the owner for, oldest first. */
  waitingBelow(id: TaskId, asks: Iterable<Ask>): WaitingPrompt[] {
    return waitingBelow(id, this.#openById, asks, (agent) => this.#agents.get(agent));
  }

  chatStatus(agent: FeedAgent): TaskStatus {
    return chatStatus(agent);
  }

  /** When the task or chat was last opened on this device. */
  openedAt(key: string): Timestamp | null {
    return this.#opened.get(key) ?? null;
  }

  markOpened(key: string): void {
    const at = nowTimestamp();
    this.#opened.delete(key);
    this.#opened.set(key, at);
    this.#deps.opened.save(key, at);
    if (this.#opened.size <= OPENED_MAX) return;
    const oldest = [...this.#opened].sort(([, a], [, b]) => a.localeCompare(b));
    for (const [old] of oldest.slice(0, this.#opened.size - OPENED_MAX)) {
      this.#opened.delete(old);
      this.#deps.opened.remove(old);
    }
  }

  /** The task view's data, once `loadDetail` answered. */
  detail(id: TaskId): TaskDetailResponse | undefined {
    return this.#details.get(id);
  }

  /** A card of a task whose view data is loaded. */
  card(id: ItemId): BoardItem | undefined {
    for (const detail of this.#details.values()) {
      const card = detail.cards.find((c) => c.id === id);
      if (card) return card;
    }
    return undefined;
  }

  /**
   * Reads the task view's data; the owner's card writes not sent yet show over its cards. A call
   * while one is in flight shares it.
   */
  loadDetail(id: TaskId): Promise<void> {
    const loading = this.#loading.get(id);
    if (loading) return loading;
    const load = this.#loadDetail(id).finally(() => this.#loading.delete(id));
    this.#loading.set(id, load);
    return load;
  }

  async #loadDetail(id: TaskId): Promise<void> {
    const detail = await this.#deps.gateway.getTask(id);
    const cards = cardsWithWrites(detail.cards, id, this.#deps.cards.pendingOps(), nowTimestamp());
    this.#details.set(id, { ...detail, cards });
    this.#setHeads(detail.catchupHeads);
    if (detail.catchup) this.#setHead(detail.catchup.taskId, detail.catchup.text);
    this.applyTask(detail.task);
  }

  /** Reads every loaded task view's data again, e.g. after the stream reconnected. */
  reloadDetails(): void {
    for (const id of this.#details.keys()) void this.loadDetail(id).catch(() => undefined);
  }

  /** A card from the project's stream; one with an unsent local write keeps the local copy. */
  applyCard(card: BoardItem): void {
    if (this.#deps.cards.isPending(card.id)) return;
    for (const [id, detail] of this.#details) {
      if (card.taskId !== id && !detail.cards.some((c) => c.id === card.id)) continue;
      this.#details.set(id, { ...detail, cards: withCard(detail.cards, id, card) });
    }
  }

  applyCardDelete(cardId: ItemId): void {
    if (this.#deps.cards.isPending(cardId)) return;
    for (const [id, detail] of this.#details) {
      if (!detail.cards.some((c) => c.id === cardId)) continue;
      this.#details.set(id, { ...detail, cards: detail.cards.filter((c) => c.id !== cardId) });
    }
  }

  /** The owner typed in a note card; sent after a pause in typing. */
  editNote(taskId: TaskId, cardId: ItemId, text: string): void {
    const patch = { data: { text } };
    this.#cardWrite(taskId, { kind: 'updateItem', itemId: cardId, patch }, TEXT_DEBOUNCE_MS);
  }

  /** The owner left the note's editor: its text goes now. */
  commitNote(cardId: ItemId): void {
    this.#deps.cards.flush(cardId);
  }

  /** Adds an empty note card to the task, on the project's board `boardId`. Returns its id. */
  addNote(taskId: TaskId, boardId: BoardId): ItemId {
    const itemId = newItemId();
    const input = { id: itemId, kind: 'note' as const, taskId, data: { text: '' } };
    this.#cardWrite(taskId, { kind: 'createItem', itemId, boardId, input }, 0);
    return itemId;
  }

  /** The owner changed a note's colour. */
  setNoteData(taskId: TaskId, cardId: ItemId, data: Partial<Pick<NoteData, 'color'>>): void {
    this.#cardWrite(taskId, { kind: 'updateItem', itemId: cardId, patch: { data } }, 0);
  }

  /** Pins a card to the top of its task's panel, or unpins it. */
  pinCard(taskId: TaskId, cardId: ItemId, pinned: boolean): void {
    this.#cardWrite(taskId, { kind: 'updateItem', itemId: cardId, patch: { pinned } }, 0);
  }

  /** Notes deleted on this page and not put back; a view showing one leaves it. */
  readonly #deletedNotes = new SvelteSet<ItemId>();

  deletedHere(cardId: ItemId): boolean {
    return this.#deletedNotes.has(cardId);
  }

  /** Deletes a note card at once and shows "Deleted <label> · Undo", which puts it back. */
  deleteNote(taskId: TaskId, card: NoteItem, label: string): void {
    this.#cardWrite(taskId, { kind: 'deleteItem', itemId: card.id }, 0);
    this.#deletedNotes.add(card.id);
    this.#show({
      text: `Deleted ${label}`,
      undo: () => {
        this.#deletedNotes.delete(card.id);
        const input = {
          id: card.id,
          kind: 'note' as const,
          taskId: card.taskId ?? taskId,
          pinned: card.pinned,
          sourceSessionId: card.sourceSessionId,
          supersedesId: card.supersedesId,
          data: card.data,
        };
        this.#cardWrite(
          taskId,
          { kind: 'createItem', itemId: card.id, boardId: card.boardId, input },
          0,
        );
      },
    });
  }

  #cardWrite(taskId: TaskId, op: Parameters<SaveQueue['enqueue']>[0], debounceMs: number): void {
    const detail = this.#details.get(taskId);
    if (detail) {
      const cards = cardsWithWrites(detail.cards, taskId, [op], nowTimestamp());
      this.#details.set(taskId, { ...detail, cards });
    }
    this.#deps.cards.enqueue(op, { debounceMs });
  }

  /**
   * Starts a chat on the task, `note` added to its packet, with `config`'s model, effort and
   * account (else the settings'). Returns the chat's id; it shows once the server has it.
   */
  start(
    id: TaskId,
    note?: string,
    message?: string,
    config?: Pick<StartTaskSessionInput, 'model' | 'effort' | 'account'>,
  ): AgentId {
    const sessionId = newAgentId();
    const first = message?.trim() ?? '';
    const input = {
      sessionId,
      messageId: newMessageId(),
      itemId: newItemId(),
      ...(config?.model !== undefined && { model: config.model }),
      ...(config?.effort !== undefined && { effort: config.effort }),
      ...(config?.account !== undefined && { account: config.account }),
      ...(note !== undefined && note.trim() !== '' && { note }),
      ...(first !== '' && { message: { id: newMessageId(), text: first } }),
    };
    this.#deps.writes.push({ kind: 'start', taskId: id, input });
    return sessionId;
  }

  /** A start of a chat on the task that is on its way to the server: `sessionId`'s, else any. */
  pendingStart(id: TaskId, sessionId?: AgentId): StartTaskSessionInput | null {
    for (const w of this.#deps.writes.pending) {
      if (
        w.kind === 'start' &&
        w.taskId === id &&
        (sessionId === undefined || w.input.sessionId === sessionId)
      ) {
        return w.input;
      }
    }
    return null;
  }

  /**
   * Makes the chat a task of its project, titled like it, with the chat as its first session.
   * A chat not yet titled gives the default task title, which its generated title replaces.
   * Returns the task's id; the task and the move show at once.
   */
  makeTask(agent: Pick<FeedAgent, 'id' | 'projectId' | 'title'>): TaskId {
    const chatTitle = agent.title.trim();
    const title =
      chatTitle === '' || chatTitle === DEFAULT_AGENT_TITLE
        ? DEFAULT_TASK_TITLE
        : chatTitle.slice(0, TASK_TITLE_MAX);
    const taskId = this.create(agent.projectId, title);
    this.#deps.writes.push({ kind: 'adopt', taskId, agentId: agent.id });
    return taskId;
  }

  /** Closes the chat: it leaves the lists and the board at once, and its agent stops. */
  closeChat(id: AgentId): void {
    this.#deps.writes.push({ kind: 'closeChat', agentId: id, at: nowTimestamp() });
  }

  /**
   * Undoes `closeChat`: the chat, as it was before the close, shows again at once, back on board
   * slot `slot` when it was pinned. Its agent stays stopped.
   */
  reopenChat(agent: FeedAgent, slot: number | null): void {
    this.applyAgent({ ...agent, closedAt: null });
    this.#deps.writes.push({ kind: 'reopenChat', agentId: agent.id, slot });
  }

  /** A start of the task's session is on its way to the server. */
  starting(id: TaskId): boolean {
    return this.#deps.writes.pending.some((w) => w.kind === 'start' && w.taskId === id);
  }

  /** Closed tasks, newest closure first. */
  async loadClosed(): Promise<void> {
    this.closed = { ...this.closed, loading: true };
    try {
      const tasks = (await this.#deps.gateway.listClosed()).sort((a, b) =>
        (b.closedAt ?? '').localeCompare(a.closedAt ?? ''),
      );
      this.closed = { data: tasks, loading: false, error: null };
    } catch (error) {
      this.closed = { ...this.closed, loading: false, error: errorMessage(error) };
    }
  }

  /**
   * Creates a to-do in `projectId`; it shows at once. `brief` becomes its first note card.
   * Returns its id. `parentId` makes it a sub-task.
   */
  create(projectId: ProjectId, title: string, brief = '', parentId?: TaskId): TaskId {
    const id = newTaskId();
    const input = {
      id,
      title,
      ...(parentId !== undefined && { parentId }),
      ...(brief.trim() !== '' && { brief, briefItemId: newItemId() }),
    };
    this.#deps.writes.push({ kind: 'create', projectId, input, at: nowTimestamp() });
    return id;
  }

  update(id: TaskId, patch: UpdateTaskPatch): void {
    this.#deps.writes.push({ kind: 'update', taskId: id, patch });
  }

  /** The latest notice (a close with Undo, or a refused close); the shell shows it for a while. */
  notice = $state.raw<TaskNotice | null>(null);
  #noticeSeq = 0;
  readonly #finishing = new SvelteMap<TaskId, string>();

  close(id: TaskId, input: CloseTaskInput): void {
    this.#deps.writes.push({ kind: 'close', taskId: id, input, at: nowTimestamp() });
  }

  /**
   * Closes the task at once with `outcome` and shows "Closed <label> · Undo". Sub-tasks still open
   * close with it (the server's rule), so Undo opens those again too.
   */
  finish(id: TaskId, outcome: CloseOutcome, label: string): void {
    const below = this.#openBelow(id);
    this.close(id, { outcome, summary: '', evidence: [] });
    this.#finishing.set(id, label);
    this.#show({
      text: `${outcome === 'done' ? 'Closed' : 'Dropped'} ${label}`,
      undo: () => {
        this.#finishing.delete(id);
        for (const taskId of [id, ...below]) this.reopen(taskId, '');
      },
    });
  }

  /** The server refused a close: the task shows open again, and the notice says why. */
  closeRefused(id: TaskId, error: unknown): void {
    const label = this.#finishing.get(id);
    this.#finishing.delete(id);
    this.#show({
      text: `Couldn't close ${label ?? 'the task'}: ${errorMessage(error)}`,
      undo: null,
      error: true,
    });
  }

  /** What the notice's button does; the notice goes away. */
  undoNotice(): void {
    const undo = this.notice?.undo;
    this.notice = null;
    undo?.();
  }

  dismissNotice(): void {
    this.notice = null;
  }

  /** Shows `text` with a button, e.g. "Show", that runs `action`. */
  notify(text: string, actionLabel: string, action: () => void): void {
    this.#show({ text, undo: action, actionLabel });
  }

  #show(
    notice: Omit<TaskNotice, 'id' | 'error' | 'actionLabel'> & {
      error?: boolean;
      actionLabel?: string;
    },
  ): void {
    this.notice = { error: false, actionLabel: 'Undo', ...notice, id: ++this.#noticeSeq };
  }

  /** Open tasks under `id`, at any depth. */
  #openBelow(id: TaskId): TaskId[] {
    const found: TaskId[] = [];
    for (let at = 0, queue = [id]; at < queue.length; at += 1) {
      for (const task of this.open) {
        if (task.parentId === queue[at]) {
          found.push(task.id);
          queue.push(task.id);
        }
      }
    }
    return found;
  }

  /** Replaces the task's brief; its open session hears of it. */
  changeBrief(id: TaskId, text: string): void {
    this.#deps.writes.push({ kind: 'brief', taskId: id, changeId: newTaskEventId(), text });
  }

  reopen(id: TaskId, comment: string): void {
    this.#deps.writes.push({ kind: 'reopen', taskId: id, comment });
    const closed = this.closed.data;
    if (closed) this.closed = { ...this.closed, data: closed.filter((t) => t.id !== id) };
  }

  /**
   * Merges task `id` into `into`, of the same project: its sessions, cards and sub-tasks move
   * there, and it closes.
   */
  merge(id: TaskId, into: TaskId): void {
    this.#deps.writes.push({ kind: 'merge', taskId: id, into, at: nowTimestamp() });
  }

  /** The owner's last merge the server refused, shown on both tasks until dismissed. */
  mergeError = $state.raw<{
    readonly taskId: TaskId;
    readonly into: TaskId;
    readonly message: string;
  } | null>(null);

  mergeRefused(id: TaskId, into: TaskId, error: unknown): void {
    this.mergeError = { taskId: id, into, message: errorMessage(error) };
  }

  dismissMergeError(): void {
    this.mergeError = null;
  }

  /** What the task's sessions left the ones after them, newest first. */
  listHandoffs(id: TaskId): Promise<TaskHandoff[]> {
    return this.#deps.gateway.listHandoffs(id);
  }

  /** What moving the open chats of the task and its sub-tasks to `account` would do. */
  previewAccountSwitch(
    id: TaskId,
    account: AccountRef | null,
    handoffAboveTokens: number,
  ): Promise<AccountSwitchPlan> {
    return this.#deps.gateway.previewAccountSwitch(id, account, handoffAboveTokens);
  }

  /**
   * Moves the open chats of the task and its sub-tasks to `account`, as `plan` previewed; the
   * chats show it until the server answers. `label` names the account in the notice.
   */
  switchAccount(
    id: TaskId,
    account: AccountRef | null,
    label: string,
    handoffAboveTokens: number,
    plan: AccountSwitchPlan,
  ): void {
    this.#deps.writes.push({
      kind: 'switchAccount',
      id: crypto.randomUUID(),
      taskId: id,
      account,
      label,
      handoffAboveTokens,
      plan,
    });
  }

  /** `agent` with the owner's account switches the server has not taken yet. */
  withAccountSwitches(agent: Agent): Agent {
    return withAccountSwitches(agent, this.#deps.writes.pending);
  }

  /** A switch went through: the notice says what it did. */
  accountSwitched(
    write: Extract<TaskWrite, { kind: 'switchAccount' }>,
    response: AccountSwitchResponse,
  ): void {
    this.#show({ text: accountSwitchNotice(response.plan, write.label), undo: null });
  }

  switchRefused(error: unknown): void {
    this.#show({
      text: `Couldn't switch the chats: ${errorMessage(error)}`,
      undo: null,
      error: true,
    });
  }

  /** A merge went through: both tasks, and their views read again. */
  applyMerge(task: Task, merged: Task): void {
    this.applyTask(merged);
    this.applyTask(task);
    for (const id of [task.id, merged.id]) {
      if (this.#details.has(id)) void this.loadDetail(id).catch(() => undefined);
    }
  }

  /** The owner has the task on screen: its report is read. */
  markSeen(id: TaskId): void {
    const task = this.task(id);
    if (task && isTaskUnread(task)) this.#pushSeen(task);
  }

  /** The owner leaves the task: `seenAt` says when they last had it on screen. */
  markLeft(id: TaskId): void {
    const task = this.task(id);
    if (task) this.#pushSeen(task);
  }

  /** The task came on screen. */
  markShown(id: TaskId): void {
    const task = this.task(id);
    if (task) this.#pushSeen(task);
  }

  #pushSeen(task: Task): void {
    // A clock behind the server's would leave the task unread, and the page would write again.
    const now = nowTimestamp();
    const at = task.lastTurn && task.lastTurn.at > now ? task.lastTurn.at : now;
    this.#deps.writes.push({ kind: 'seen', taskId: task.id, at });
  }

  applyFeed(message: TaskFeedMessage): void {
    this.#feed = reduceFeed(this.#feed ?? EMPTY_FEED, message);
    if (message.type === 'snapshot') this.#setHeads(message.catchupHeads);
    if (message.type === 'task.upserted') this.#updateDetail(message.task);
    if (message.type === 'task.event') this.applyJournal(message.event);
  }

  /** A task from the shown project's stream or a write's answer. */
  applyTask(task: Task): void {
    this.#feed = withTask(this.#feed ?? EMPTY_FEED, task);
    this.#updateDetail(task);
    const closed = this.closed.data;
    if (closed && task.lifecycle !== 'open' && !closed.some((t) => t.id === task.id)) {
      this.closed = { ...this.closed, data: [task, ...closed] };
    }
  }

  /** An agent from the shown project's stream. */
  applyAgent(agent: FeedAgent): void {
    this.#feed = withAgent(this.#feed ?? EMPTY_FEED, agent);
    // A closed chat leaves the feed; the task's detail, which lists its closed chats, follows.
    if (agent.taskId === null) return;
    for (const [id, detail] of this.#details) {
      const at = detail.sessions.findIndex((s) => s.id === agent.id);
      const known = detail.sessions[at];
      if (known === undefined || known.closedAt === agent.closedAt) continue;
      const sessions = detail.sessions.with(at, { ...known, closedAt: agent.closedAt });
      this.#details.set(id, { ...detail, sessions });
    }
  }

  /**
   * A journal line; the open task view's journal grows by it. A task merged into the one shown
   * brought sessions and journal lines with it: the view is read again.
   */
  applyJournal(event: TaskEvent): void {
    const detail = this.#details.get(event.taskId);
    if (!detail || detail.journal.some((e) => e.id === event.id)) return;
    if (event.type === 'merged') {
      void this.loadDetail(event.taskId).catch(() => undefined);
      return;
    }
    this.#details.set(event.taskId, { ...detail, journal: [...detail.journal, event] });
  }

  /** A task's catch-up, written or refreshed; the open task view shows it. */
  applyCatchup(catchup: TaskCatchup): void {
    const detail = this.#details.get(catchup.taskId);
    if (detail) this.#details.set(catchup.taskId, { ...detail, catchup });
    this.#setHead(catchup.taskId, catchup.text);
  }

  #setHeads(heads: readonly TaskCatchupHead[]): void {
    for (const head of heads) this.#catchupHeads.set(head.taskId, head.text);
  }

  #setHead(taskId: TaskId, text: string): void {
    const head = catchupHead(text);
    if (head === '') this.#catchupHeads.delete(taskId);
    else this.#catchupHeads.set(taskId, head);
  }

  /** What the owner's last refresh request for the task did, for the catch-up header. */
  catchupAsk(id: TaskId): CatchupAsk | undefined {
    return this.#catchupAsks.get(id);
  }

  /**
   * Asks for a fresh catch-up. The new text arrives as a `task.catchup` event; the answer only
   * says whether a run started. Nothing is saved across reloads: the owner can ask again.
   * `quiet`: the app asked by itself, so "nothing new" and a failed request show no note.
   */
  refreshCatchup(id: TaskId, { quiet = false }: { quiet?: boolean } = {}): void {
    if (this.#catchupAsks.get(id)?.state === 'sending') return;
    this.#catchupAsks.set(id, { state: 'sending' });
    this.#deps.gateway.refreshCatchup(id).then(
      (response) => {
        if (response.catchup) this.applyCatchup(response.catchup);
        if (response.status !== 'nothing_new' || quiet) {
          this.#catchupAsks.delete(id);
          return;
        }
        this.#catchupAsks.set(id, { state: 'nothing_new' });
        setTimeout(() => {
          if (this.#catchupAsks.get(id)?.state === 'nothing_new') this.#catchupAsks.delete(id);
        }, NOTHING_NEW_MS);
      },
      () => {
        if (quiet) this.#catchupAsks.delete(id);
        else this.#catchupAsks.set(id, { state: 'failed' });
      },
    );
  }

  #updateDetail(task: Task): void {
    const detail = this.#details.get(task.id);
    if (detail && detail.task.updatedAt <= task.updatedAt) {
      this.#details.set(task.id, { ...detail, task });
    }
  }
}
