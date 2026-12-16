import { NotFoundError } from '@modelboard/core';
import type { Clock, EventPublisher, MarkKind, Repositories } from '@modelboard/core';
import type {
  Agent,
  AgentEntry,
  AgentEntryDraft,
  AgentFreshStart,
  AgentId,
  AgentRuntimeFields,
  AgentStatus,
  ConfigChange,
  EntryId,
  Timestamp,
  ProjectId,
} from '@modelboard/shared';
import { configChangeText } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { EntryContent } from '../runtime/agent-runtime.ts';
import { LIVE_TAIL_MAX, LiveTail } from './live-tail.ts';
import { anchorAtEnd } from './session-files.ts';
import type { CurrentSession, MarkAnchor, SessionFiles } from './session-files.ts';
import { mergeTranscript, toTranscriptMark } from './transcript-merge.ts';

/** The entries stored as marks: what Claude's session files lack. */
export type MarkContent = Extract<EntryContent, { kind: MarkKind }>;

export type UserMessageMark = Extract<MarkContent, { kind: 'user_message' }>;

/** A mark's kind-specific fields, as stored. */
const markData = (mark: MarkContent): Record<string, unknown> => {
  const data: Record<string, unknown> = { ...mark };
  delete data['id'];
  delete data['kind'];
  return data;
};

/** Statuses of a turn that has started; waiting in the queue is not part of the turn. */
const IN_TURN: ReadonlySet<AgentStatus> = new Set(['running', 'awaiting_permission']);

/**
 * The host's and workers' writes to agent rows and transcripts, each followed by its event.
 * Writes for one agent run one at a time, in call order, so entries keep the order the session
 * produced them and runtime updates never overwrite each other.
 *
 * Chat content is only published (Claude Code's session file stores it); metadata is stored as
 * marks. A worker tracks its agent: it keeps a live tail and the anchor for the next mark. A
 * process that does not (the host recovering an agent) anchors marks at the end of the
 * session file and publishes them with their final seq.
 */
export class AgentRecords {
  readonly #repos: Repositories;
  readonly #events: EventPublisher;
  readonly #clock: Clock;
  readonly #chains = new Map<AgentId, Promise<unknown>>();
  readonly #projects = new Map<AgentId, ProjectId>();
  readonly #files: SessionFiles;
  readonly #tails = new Map<AgentId, LiveTail>();
  readonly #anchors = new Map<AgentId, MarkAnchor>();
  readonly #logger: Pick<Logger, 'warn'> | null;

  constructor(
    repos: Repositories,
    events: EventPublisher,
    clock: Clock,
    files: SessionFiles,
    logger: Pick<Logger, 'warn'> | null = null,
  ) {
    this.#repos = repos;
    this.#events = events;
    this.#clock = clock;
    this.#files = files;
    this.#logger = logger;
  }

  async get(id: AgentId): Promise<Agent> {
    const agent = await this.#repos.agents.findById(id);
    if (!agent) throw new NotFoundError('agent', id);
    this.#projects.set(id, agent.projectId);
    return agent;
  }

  /** Runs `work` after every earlier write for this agent has finished. */
  serial<T>(id: AgentId, work: () => Promise<T>): Promise<T> {
    const previous = this.#chains.get(id) ?? Promise.resolve();
    const next = previous.then(work, work);
    const settled = next.catch(() => undefined);
    this.#chains.set(id, settled);
    void settled.then(() => {
      if (this.#chains.get(id) === settled) this.#chains.delete(id);
    });
    return next;
  }

  /** Resolves when every queued write has finished. */
  async flush(): Promise<void> {
    while (this.#chains.size > 0) await Promise.all(this.#chains.values());
  }

  /**
   * From now on this process writes the agent's transcript: marks get provisional seqs and go
   * into the live tail with the content, and anchors follow the entries published here.
   */
  track(id: AgentId, anchor: MarkAnchor): void {
    this.#tail(id);
    this.#anchors.set(id, anchor);
  }

  /** Where the agent's next mark goes, for a tracked agent. */
  anchor(id: AgentId): MarkAnchor | undefined {
    return this.#anchors.get(id);
  }

  setAnchor(id: AgentId, change: Partial<MarkAnchor>): void {
    const anchor = this.#anchors.get(id);
    if (anchor) this.#anchors.set(id, { ...anchor, ...change });
  }

  /** The entries published here that the session file may not hold yet. */
  liveEntries(id: AgentId): AgentEntry[] {
    return this.#tails.get(id)?.entries() ?? [];
  }

  /**
   * Publishes chat content with a provisional seq; it is never stored, since Claude Code's
   * session file holds it. Replacing an entry (a tool call getting its result) keeps its seq.
   */
  publishEntry(id: AgentId, content: EntryContent): Promise<AgentEntry> {
    return this.serial(id, async () => {
      const projectId = await this.#projectOf(id);
      const tail = this.#tail(id);
      const { entry, isNew } = tail.put({ ...content, agentId: id, createdAt: this.#clock.now() });
      if (isNew) this.setAnchor(id, { afterEntryId: entry.id });
      this.#events.publish(projectId, { type: 'agent.entry', entry });
      return entry;
    });
  }

  /**
   * Stores what the session file lacks (a user message, permission request, turn result or
   * notice) as a mark and publishes it. It goes after the agent's last entry as of the write;
   * `anchor` overrides parts of that position.
   */
  writeMark(id: AgentId, mark: MarkContent, anchor?: Partial<MarkAnchor>): Promise<AgentEntry> {
    return this.serial(id, async () => {
      const projectId = await this.#projectOf(id);
      const tail = this.#tails.get(id);
      const session = tail ? null : await this.#files.current(id);
      const at: MarkAnchor = {
        ...(this.#anchors.get(id) ?? anchorAtEnd(session ?? { ordinal: null, index: null })),
        ...anchor,
      };
      const { id: entryId, kind, ...data } = mark;
      const createdAt = this.#clock.now();
      await this.#repos.marks.insert({
        id: entryId,
        agentId: id,
        kind,
        sessionOrdinal: at.sessionOrdinal,
        afterEntryId: at.afterEntryId,
        claudeUuid: null,
        blockIndex: null,
        data,
        createdAt,
      });
      const draft: AgentEntryDraft = { ...mark, agentId: id, createdAt };
      const entry = tail
        ? tail.put(draft).entry
        : { ...draft, seq: await this.#finalSeq(id, entryId, session) };
      this.#events.publish(projectId, { type: 'agent.entry', entry });
      return entry;
    });
  }

  /** Replaces a mark's fields (a permission decision) and publishes it in its place. */
  updateMark(id: AgentId, mark: MarkContent): Promise<AgentEntry | undefined> {
    return this.serial(id, async () => {
      const projectId = await this.#projectOf(id);
      const stored = await this.#repos.marks.update(mark.id, { data: markData(mark) });
      if (!stored) return undefined;
      const draft: AgentEntryDraft = { ...mark, agentId: id, createdAt: stored.createdAt };
      const tail = this.#tails.get(id);
      const entry = tail
        ? tail.put(draft).entry
        : { ...draft, seq: await this.#finalSeq(id, mark.id, null) };
      this.#events.publish(projectId, { type: 'agent.entry', entry });
      return entry;
    });
  }

  /**
   * Stores the user messages `find` returns, which a running turn has just taken in, and moves
   * them after everything published so far: they show where the turn took them in. `find` runs
   * in write order, so entries published after this call follow the messages. `anchor`: marks
   * written next follow the last of them.
   */
  takeIn(
    id: AgentId,
    find: () => Promise<readonly UserMessageMark[]>,
    options: { anchor?: boolean } = {},
  ): Promise<void> {
    return this.serial(id, async () => {
      const marks = await find();
      const last = marks.at(-1);
      if (!last) return;
      if (options.anchor === true) this.setAnchor(id, { afterEntryId: last.id });
      const projectId = await this.#projectOf(id);
      for (const mark of marks) {
        const stored = await this.#repos.marks.update(mark.id, { data: markData(mark) });
        if (!stored) continue;
        const draft: AgentEntryDraft = { ...mark, agentId: id, createdAt: stored.createdAt };
        const tail = this.#tails.get(id);
        const entry = tail
          ? tail.move(draft)
          : { ...draft, seq: await this.#finalSeq(id, mark.id, null) };
        this.#events.publish(projectId, { type: 'agent.entry', entry });
      }
    });
  }

  notice(id: AgentId, text: string): Promise<AgentEntry> {
    return this.writeMark(id, { id: crypto.randomUUID() as EntryId, kind: 'notice', text });
  }

  /** The line about a model or effort change. */
  configNotice(id: AgentId, config: ConfigChange): Promise<AgentEntry> {
    return this.writeMark(id, {
      id: crypto.randomUUID() as EntryId,
      kind: 'notice',
      text: configChangeText(config),
      config,
    });
  }

  /**
   * The messages went to Claude as one prompt line with uuid `lineUuid`, in order, each from
   * its `blockIndex` up to the next one's. Marks written next follow that line. The messages
   * after the first are published again: they joined its prompt (`joinsPrompt`).
   */
  placeUserMessages(
    id: AgentId,
    messages: readonly { id: EntryId; blockIndex: number }[],
    lineUuid: EntryId,
  ): Promise<void> {
    return this.serial(id, async () => {
      await Promise.all(
        messages.map((m) => this.#repos.marks.setClaudeRef(m.id, lineUuid, m.blockIndex)),
      );
      this.setAnchor(id, { afterEntryId: lineUuid });
      const joined = messages.filter((m) => m.id !== lineUuid);
      if (joined.length === 0) return;
      const projectId = await this.#projectOf(id);
      for (const { id: entryId } of joined) {
        const mark = await this.#repos.marks.findById(entryId);
        if (!mark) continue;
        const draft = toTranscriptMark(mark).entry;
        const tail = this.#tails.get(id);
        const entry = tail
          ? tail.put(draft).entry
          : { ...draft, seq: await this.#finalSeq(id, entryId, null) };
        this.#events.publish(projectId, { type: 'agent.entry', entry });
      }
    });
  }

  /**
   * The message went to a running turn under its own id, which the session file's line for it
   * carries. Marks keep their anchor: the line comes wherever the turn takes the message in.
   */
  placeMidTurnMessage(id: AgentId, messageId: EntryId): Promise<void> {
    return this.serial(id, async () => {
      await this.#repos.marks.setClaudeRef(messageId, messageId, 0);
    });
  }

  /**
   * Moves live entries to their final seqs (`keys`, from merging the session file), drops the
   * ones the file now holds, and publishes the seqs that changed.
   */
  rekey(
    id: AgentId,
    keys: ReadonlyMap<string, number>,
    confirmed: (entry: AgentEntry) => boolean,
  ): Promise<void> {
    return this.serial(id, async () => {
      const tail = this.#tails.get(id);
      if (!tail) return;
      const seqs = tail.settle(keys, confirmed);
      if (seqs.length === 0) return;
      const projectId = await this.#projectOf(id);
      this.#events.publish(projectId, { type: 'agent.rekeyed', agentId: id, seqs });
    });
  }

  /**
   * Applies `change` to the current runtime fields and publishes the updated agent. A status that
   * enters a turn stamps `turnStartedAt`.
   */
  updateRuntime(
    id: AgentId,
    change: (agent: Agent, now: Timestamp) => Partial<AgentRuntimeFields>,
  ): Promise<Agent> {
    return this.serial(id, async () => {
      const agent = await this.get(id);
      const now = this.#clock.now();
      const next = { ...agent, ...change(agent, now), updatedAt: now };
      if (IN_TURN.has(next.status) && !IN_TURN.has(agent.status)) next.turnStartedAt = now;
      await this.#repos.agents.updateRuntime(id, next, next.updatedAt);
      this.#events.publish(agent.projectId, { type: 'agent.upserted', agent: next });
      return next;
    });
  }

  setStatus(id: AgentId, status: AgentStatus): Promise<Agent> {
    return this.updateRuntime(id, () => ({ status }));
  }

  /**
   * Clears `Agent.freshStart` once the chat's new conversation exists, unless the owner moved
   * the chat again since it was read as `answered`.
   */
  clearFreshStart(id: AgentId, answered: AgentFreshStart): Promise<void> {
    return this.serial(id, async () => {
      const agent = await this.get(id);
      if (JSON.stringify(agent.freshStart) !== JSON.stringify(answered)) return;
      const now = this.#clock.now();
      await this.#repos.agents.setFreshStart(id, null, now);
      this.#events.publish(agent.projectId, {
        type: 'agent.upserted',
        agent: { ...agent, freshStart: null, updatedAt: now },
      });
    });
  }

  /**
   * Stores a generated title unless the agent was renamed, and publishes the agent if so. The
   * agent's task takes it too while the task still has the default title.
   */
  setTitleIfDefault(id: AgentId, title: string): Promise<void> {
    return this.serial(id, async () => {
      const agent = await this.#repos.agents.setTitleIfDefault(id, title, this.#clock.now());
      if (!agent) return;
      this.#events.publish(agent.projectId, { type: 'agent.upserted', agent });
      if (!agent.taskId) return;
      const task = await this.#repos.tasks.setTitleIfDefault(
        agent.taskId,
        title,
        this.#clock.now(),
      );
      if (task) this.#events.publish(task.projectId, { type: 'task.upserted', task });
    });
  }

  /** Publishes live partial text; never stored. */
  delta(id: AgentId, entryId: EntryId, kind: 'text' | 'thinking', text: string): void {
    const projectId = this.#projects.get(id);
    if (projectId === undefined) return;
    this.#events.publish(projectId, { type: 'agent.delta', agentId: id, entryId, kind, text });
  }

  /** Where the mark sits in the merged transcript, for a process that keeps no live tail. */
  async #finalSeq(id: AgentId, entryId: EntryId, known: CurrentSession | null): Promise<number> {
    const session = known ?? (await this.#files.current(id));
    const marks = await this.#repos.marks.listByAgent(id);
    const merged = mergeTranscript({
      agentId: id,
      bands:
        session.ordinal === null
          ? []
          : [{ ordinal: session.ordinal, file: session.index, copiedBytes: session.copiedBytes }],
      marks: marks.map(toTranscriptMark),
    });
    const seq = merged.find((e) => e.id === entryId)?.seq;
    if (seq === undefined) throw new NotFoundError('mark', entryId);
    return seq;
  }

  #tail(id: AgentId): LiveTail {
    let tail = this.#tails.get(id);
    if (!tail) {
      const onOverflow = (): void => {
        this.#logger?.warn(
          { agentId: id, max: LIVE_TAIL_MAX },
          'the session file confirms no live entries; the live tail drops its oldest',
        );
      };
      tail = new LiveTail(Date.now, { onOverflow });
      this.#tails.set(id, tail);
    }
    return tail;
  }

  async #projectOf(id: AgentId): Promise<ProjectId> {
    return this.#projects.get(id) ?? (await this.get(id)).projectId;
  }
}
