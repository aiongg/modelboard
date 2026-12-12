import {
  HISTORY_CHUNKS_PAGE,
  HISTORY_CHUNKS_PAGE_MAX,
  UPLOAD_MAX_BYTES,
  type HistoryChunk,
  type HistoryConversation,
  type HistorySearchResponse,
  type MachineId,
} from '@modelboard/shared';
import {
  conversationFileName,
  conversationMarkdown,
  EMPTY_HISTORY_SEARCH,
  firstChunkFor,
  historySearchParams,
  mergeAccounts,
  mergeConversations,
  mergeHitGroups,
  mergeProjects,
  type ChunkRange,
  type HistorySearchInput,
  type MergedConversation,
  type MergedHitGroup,
} from '../core/history.ts';
import { errorMessage } from '../ports/errors.ts';
import type { HistoryGateway } from '../ports/historyGateway.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';

/** A machine's answer to the current search, or to the recent list. */
export type MachineAnswer<T> =
  | { readonly machine: MachineId | null; readonly kind: 'pending' }
  | { readonly machine: MachineId | null; readonly kind: 'done'; readonly value: T }
  | { readonly machine: MachineId | null; readonly kind: 'failed'; readonly message: string };

/** Something a machine said about its answer: a fallback note or why it failed. */
export interface MachineNote {
  readonly machine: MachineId | null;
  readonly text: string;
  readonly failed: boolean;
}

export interface HistoryStoreOptions {
  /** The machines to ask, this instance (null) first; offline ones left out. */
  readonly machines: () => readonly (MachineId | null)[];
  /** Wait after typing before searching. */
  readonly debounceMs?: number;
}

const SAVED_KEY = 'search';
const DEBOUNCE_MS = 300;

const isAbort = (signal: AbortSignal): boolean => signal.aborted;

/**
 * The history search screen: what the user typed and picked (kept across reloads), and each
 * machine's answer, searched in parallel so a slow machine never holds up the others.
 */
export class HistoryStore {
  input = $state<HistorySearchInput>(EMPTY_HISTORY_SEARCH);
  /** Answers to the last search sent, one per machine asked. */
  answers = $state.raw<readonly MachineAnswer<HistorySearchResponse>[]>([]);
  /** Conversations of every machine, newest first, for the screen with no query. */
  recentAnswers = $state.raw<readonly MachineAnswer<readonly MergedConversation[]>[]>([]);
  /** Project keys and names, and account names, of every machine that answered. */
  projects = $state.raw<readonly { key: string; name: string }[]>([]);
  accounts = $state.raw<readonly string[]>([]);

  readonly results: MergedHitGroup[] = $derived(
    mergeHitGroups(
      this.answers.flatMap((a) =>
        a.kind === 'done' ? [{ machine: a.machine, conversations: a.value.conversations }] : [],
      ),
    ),
  );
  readonly recent: MergedConversation[] = $derived(
    mergeConversations(
      this.recentAnswers.flatMap((a) =>
        a.kind === 'done' ? [{ machine: a.machine, conversations: a.value }] : [],
      ),
    ),
  );
  readonly searching = $derived(this.answers.some((a) => a.kind === 'pending'));
  /** Machines whose answer arrived, for showing machine names only when there are several. */
  readonly answered = $derived(this.answers.filter((a) => a.kind === 'done').length);
  readonly notes: MachineNote[] = $derived(
    this.answers.flatMap((a): MachineNote[] => {
      if (a.kind === 'failed') return [{ machine: a.machine, text: a.message, failed: true }];
      if (a.kind === 'done' && a.value.note !== null) {
        return [{ machine: a.machine, text: a.value.note, failed: false }];
      }
      return [];
    }),
  );

  readonly #gateway: HistoryGateway;
  readonly #storage: KeyedStorage<HistorySearchInput>;
  readonly #machines: () => readonly (MachineId | null)[];
  readonly #debounceMs: number;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #search: AbortController | null = null;
  #recent: AbortController | null = null;
  /** The request the shown answers belong to, so an equal one is not sent again. */
  #sent: string | null = null;

  constructor(
    gateway: HistoryGateway,
    storage: KeyedStorage<HistorySearchInput>,
    options: HistoryStoreOptions,
  ) {
    this.#gateway = gateway;
    this.#storage = storage;
    this.#machines = options.machines;
    this.#debounceMs = options.debounceMs ?? DEBOUNCE_MS;
    const saved = storage.loadAll().find(([key]) => key === SAVED_KEY)?.[1];
    if (saved) this.input = { ...EMPTY_HISTORY_SEARCH, ...saved };
  }

  /** Changes the query or filters, saves them at once and searches after a pause in typing. */
  set(patch: Partial<HistorySearchInput>): void {
    this.input = { ...this.input, ...patch };
    this.#storage.save(SAVED_KEY, this.input);
    clearTimeout(this.#timer);
    const typing = Object.keys(patch).every((key) => key === 'query');
    if (typing) {
      this.#timer = setTimeout(() => {
        this.search();
      }, this.#debounceMs);
    } else this.search();
  }

  /** Searches for the current input now, unless its answers are already shown; `force` asks again. */
  search(force = false): void {
    clearTimeout(this.#timer);
    const params = historySearchParams(this.input);
    const key = params === null ? null : JSON.stringify(params);
    if (!force && key === this.#sent) return;
    this.#search?.abort();
    this.#search = null;
    this.#sent = key;
    if (params === null) {
      this.answers = [];
      return;
    }
    const controller = new AbortController();
    this.#search = controller;
    const machines = this.#machines();
    this.answers = machines.map((machine) => ({ machine, kind: 'pending' }));
    for (const machine of machines) {
      this.#gateway.search(machine, params, controller.signal).then(
        (value) => {
          if (!isAbort(controller.signal)) this.#answer({ machine, kind: 'done', value });
        },
        (error: unknown) => {
          if (isAbort(controller.signal)) return;
          this.#answer({ machine, kind: 'failed', message: errorMessage(error) });
        },
      );
    }
  }

  #answer(answer: MachineAnswer<HistorySearchResponse>): void {
    this.answers = this.answers.map((a) => (a.machine === answer.machine ? answer : a));
  }

  /** Loads every machine's most recent conversations, for the screen with no query. */
  loadRecent(): void {
    this.#recent?.abort();
    const controller = new AbortController();
    this.#recent = controller;
    const machines = this.#machines();
    this.recentAnswers = machines.map((machine) => ({ machine, kind: 'pending' }));
    const project = this.input.project === '' ? undefined : this.input.project;
    const account = this.input.account === '' ? undefined : this.input.account;
    for (const machine of machines) {
      this.#gateway.conversations(machine, { project, account }, controller.signal).then(
        (response) => {
          if (isAbort(controller.signal)) return;
          const value = response.conversations.map((c) => ({
            ...c,
            machine,
            key: `${machine ?? ''}/${c.id}`,
          }));
          this.#recentAnswer({ machine, kind: 'done', value });
        },
        (error: unknown) => {
          if (isAbort(controller.signal)) return;
          this.#recentAnswer({ machine, kind: 'failed', message: errorMessage(error) });
        },
      );
    }
  }

  #recentAnswer(answer: MachineAnswer<readonly MergedConversation[]>): void {
    this.recentAnswers = this.recentAnswers.map((a) => (a.machine === answer.machine ? answer : a));
  }

  /** The projects and accounts the filters offer, from every machine that answers. */
  async loadFacets(): Promise<void> {
    const machines = this.#machines();
    const [projects, accounts] = await Promise.all([
      Promise.allSettled(machines.map((m) => this.#gateway.projects(m))),
      Promise.allSettled(machines.map((m) => this.#gateway.accounts(m))),
    ]);
    const answered = <T>(answers: PromiseSettledResult<T>[]): T[] =>
      answers.flatMap((a) => (a.status === 'fulfilled' ? [a.value] : []));
    this.projects = mergeProjects(answered(projects).map((r) => r.projects));
    this.accounts = mergeAccounts(answered(accounts).map((r) => r.accounts.map((a) => a.name)));
  }

  /** The Similar sheet of one screen. */
  similarSearch(): SimilarSearch {
    return new SimilarSearch(async (machine, ref) => {
      const scope = this.input.mainOnly ? 'main' : 'all';
      const response = await this.#gateway.similar(machine, { ref, scope });
      return mergeHitGroups([{ machine, conversations: response.conversations }]);
    });
  }

  /** A reader for conversation `id` on `machine`, starting near chunk `at`. */
  reader(machine: MachineId | null, id: string, at: number | null): HistoryReader {
    return new HistoryReader(this.#gateway, machine, id, at);
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.#search?.abort();
    this.#recent?.abort();
  }
}

/** Conversations near one chunk in meaning, shown in a sheet; only the last request asked counts. */
export class SimilarSearch {
  open = $state(false);
  /** Null while the answer is on its way. */
  groups = $state.raw<MergedHitGroup[] | null>(null);
  error = $state<string | null>(null);

  readonly #find: (machine: MachineId | null, ref: string) => Promise<MergedHitGroup[]>;
  #run = 0;

  constructor(find: (machine: MachineId | null, ref: string) => Promise<MergedHitGroup[]>) {
    this.#find = find;
  }

  /** Opens the sheet on the conversations near chunk `ref`, on the machine that has it. */
  async show(machine: MachineId | null, ref: string): Promise<void> {
    const run = ++this.#run;
    this.open = true;
    this.groups = null;
    this.error = null;
    try {
      const groups = await this.#find(machine, ref);
      if (run === this.#run) this.groups = groups;
    } catch (error) {
      if (run === this.#run) this.error = errorMessage(error);
    }
  }

  close(): void {
    this.open = false;
  }
}

/** One conversation as the reader shows it: its header and a run of loaded chunks. */
export class HistoryReader {
  header = $state.raw<HistoryConversation | null>(null);
  /** Why the header or first chunks could not be loaded. */
  error = $state<string | null>(null);
  /** Consecutive chunks, in order. */
  chunks = $state.raw<readonly HistoryChunk[]>([]);
  /** Chunks the conversation has. */
  total = $state(0);
  /** `from` for the next page; null once the last chunk is loaded. */
  next = $state<number | null>(null);
  loadingEarlier = $state(false);
  loadingLater = $state(false);
  /** Why loading more chunks failed. */
  pageError = $state<string | null>(null);
  /** The conversation is being handed to a new chat. */
  continuing = $state(false);
  /** Why it could not be. */
  continueError = $state<string | null>(null);

  readonly machine: MachineId | null;
  readonly id: string;
  readonly at: number | null;
  readonly #gateway: HistoryGateway;
  readonly #abort = new AbortController();

  constructor(gateway: HistoryGateway, machine: MachineId | null, id: string, at: number | null) {
    this.#gateway = gateway;
    this.machine = machine;
    this.id = id;
    this.at = at;
  }

  /** The seq of the first loaded chunk. */
  get first(): number {
    return this.chunks[0]?.seq ?? firstChunkFor(this.at);
  }

  async load(): Promise<void> {
    this.error = null;
    const signal = this.#abort.signal;
    try {
      const [header, page] = await Promise.all([
        this.#gateway.conversation(this.machine, this.id, signal),
        this.#gateway.chunks(
          this.machine,
          this.id,
          { from: firstChunkFor(this.at), limit: HISTORY_CHUNKS_PAGE },
          signal,
        ),
      ]);
      if (signal.aborted) return;
      this.header = header.conversation;
      this.chunks = page.chunks;
      this.total = page.total;
      this.next = page.next;
    } catch (error) {
      if (!signal.aborted) this.error = errorMessage(error);
    }
  }

  /** Loads the page before the first loaded chunk. */
  async earlier(): Promise<void> {
    const first = this.first;
    if (first === 0 || this.loadingEarlier) return;
    const from = Math.max(0, first - HISTORY_CHUNKS_PAGE);
    this.loadingEarlier = true;
    await this.#page(from, first - from, (chunks) => {
      this.chunks = [...chunks.filter((c) => c.seq < first), ...this.chunks];
    });
    this.loadingEarlier = false;
  }

  /** Loads the page after the last loaded chunk. */
  async later(): Promise<void> {
    const from = this.next;
    if (from === null || this.loadingLater) return;
    this.loadingLater = true;
    await this.#page(from, HISTORY_CHUNKS_PAGE, (chunks, next) => {
      const last = this.chunks.at(-1)?.seq ?? -1;
      this.chunks = [...this.chunks, ...chunks.filter((c) => c.seq > last)];
      this.next = next;
    });
    this.loadingLater = false;
  }

  async #page(
    from: number,
    limit: number,
    apply: (chunks: readonly HistoryChunk[], next: number | null) => void,
  ): Promise<void> {
    this.pageError = null;
    const signal = this.#abort.signal;
    try {
      const page = await this.#gateway.chunks(this.machine, this.id, { from, limit }, signal);
      if (signal.aborted) return;
      this.total = page.total;
      apply(page.chunks, page.next);
    } catch (error) {
      if (!signal.aborted) this.pageError = errorMessage(error);
    }
  }

  /** Every chunk of the conversation, for handing it to a new chat. */
  async all(): Promise<HistoryChunk[]> {
    const chunks: HistoryChunk[] = [];
    let from: number | null = 0;
    while (from !== null) {
      const page = await this.#gateway.chunks(
        this.machine,
        this.id,
        { from, limit: HISTORY_CHUNKS_PAGE_MAX },
        this.#abort.signal,
      );
      chunks.push(...page.chunks);
      from = page.next;
    }
    return chunks;
  }

  /**
   * Hands the conversation, or its chunks in `range`, as a Markdown file to `start`, which
   * opens a new chat with it.
   */
  async continueWith(
    range: ChunkRange | null,
    start: (text: string, file: File) => Promise<void>,
  ): Promise<void> {
    const c = this.header;
    if (c === null || this.continuing) return;
    this.continuing = true;
    this.continueError = null;
    try {
      const text = conversationMarkdown(c, range ? this.chunks : await this.all(), range);
      const file = new File([text], conversationFileName(c.title, range), {
        type: 'text/markdown',
      });
      if (file.size > UPLOAD_MAX_BYTES) {
        this.continueError =
          'This conversation is too long to attach; select the part to continue from.';
        return;
      }
      const part = range ? 'Part of an earlier conversation' : 'An earlier conversation';
      await start(`${part}, "${c.title}", is attached as context.\n\n`, file);
    } catch (error) {
      this.continueError = `Couldn't continue: ${errorMessage(error)}`;
    } finally {
      this.continuing = false;
    }
  }

  dispose(): void {
    this.#abort.abort();
  }
}
