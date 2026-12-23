import {
  ENTRIES_PAGE_MAX,
  MESSAGE_ATTACHMENTS_MAX,
  isProvisionalSeq,
  newMessageId,
  overHandoffLimit,
  type Agent,
  type AgentConfigFields,
  type AgentEntry,
  type AgentId,
  type EntryId,
  type ItemId,
  type MessageAttachment,
  type MessageId,
  type PermissionRequestId,
  type QuestionAnswers,
  type PickUpAgentInput,
  type ProjectId,
  type RewindId,
  type Timestamp,
} from '@modelboard/shared';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { agentActivity, newsEndedAt, type AgentActivity } from '../core/agentStatus.ts';
import { reconnectDelay } from '../core/backoff.ts';
import { nowTimestamp } from '../core/clock.ts';
import { forkDraft } from '../core/fork.ts';
import { definedFields } from '../core/objects.ts';
import { appliedRun, sameRun, type RunChoice } from '../core/runChoice.ts';
import {
  hasPendingPermission,
  mergeEntries,
  rekeyEntries,
  resyncCursor,
  type LiveDelta,
  type OutgoingMessage,
  type PickedUpFrom,
} from '../core/transcript.ts';
import type { AgentGateway } from '../ports/agentGateway.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import { errorMessage, GatewayError, isRetryable } from '../ports/errors.ts';

export type { LiveDelta } from '../core/transcript.ts';

/** A message as kept on the device until the server has it. */
export interface StoredMessage {
  readonly agentId: AgentId;
  readonly id: MessageId;
  readonly text: string;
  readonly attachments: readonly MessageAttachment[];
  readonly createdAt: Timestamp;
  readonly failed: boolean;
  /** The server has it, and holds it for the chat that continues this one. */
  readonly sent?: boolean;
  /** Failed for a reason that may pass, so it is sent again when its machine returns. */
  readonly retryable: boolean;
  readonly handoff?: boolean;
  /** The first message of a chat that waits on a pickup: it carries the old chat. */
  readonly pickedUpFrom?: PickedUpFrom;
  /** The model and effort the message's turn runs on, changed with it. */
  readonly run?: RunChoice;
}

export interface AgentsStorage {
  /** Composer text by agent id. */
  readonly drafts: KeyedStorage<string>;
  /** Board items attached to the composer's message, by agent id. */
  readonly draftAttachments: KeyedStorage<readonly MessageAttachment[]>;
  /** Model and effort chosen for the next message, by agent id. */
  readonly runChoices: KeyedStorage<RunChoice>;
  /** Unsent messages by message id. */
  readonly outbox: KeyedStorage<StoredMessage>;
  /**
   * The finished turn (its `lastActivityAt`) this device last showed, by agent id; under
   * `SEEN_SINCE`, when this device started keeping track.
   */
  readonly seen: KeyedStorage<Timestamp>;
}

/** Key of the `seen` record from which on turns count as unseen; earlier ones count as seen. */
const SEEN_SINCE = 'since';

const LOAD_ERROR = "Couldn't load the chat: ";

/**
 * Agents of every loaded project, their transcript entries, live partial text, and the
 * messages typed here that the server has not echoed yet. The server owns agents (the host
 * writes their runtime state), so server versions always win over optimistic copies.
 */
const HOST_RETRY_MAX = 10;

/** The host restarts, or the agent's machine reconnects, during a deploy. */
const isBrieflyAway = (error: unknown): boolean =>
  error instanceof GatewayError &&
  (error.code === 'host_unavailable' || error.code === 'machine_unavailable');

/** The server gives the chat's messages to the chat that continues it. */
const goesOnElsewhere = (agent: Agent): boolean =>
  agent.closedAt !== null || overHandoffLimit(agent);

const HANDOFF_FAILED = "Couldn't ask for a handoff";
export class AgentsStore {
  readonly agents = new SvelteMap<AgentId, Agent>();
  /** Transcript entries per agent, in `seq` order. */
  readonly entries = new SvelteMap<AgentId, AgentEntry[]>();
  readonly deltas = new SvelteMap<AgentId, LiveDelta>();
  /** Composer text not sent yet, kept across reloads. */
  readonly drafts = new SvelteMap<AgentId, string>();
  /** Board items attached to the composer's message, kept across reloads like its text. */
  readonly draftAttachments = new SvelteMap<AgentId, readonly MessageAttachment[]>();
  /**
   * Model and effort chosen in a chat for its next message, kept across reloads like its text;
   * they go with that message.
   */
  readonly runChoices = new SvelteMap<AgentId, RunChoice>();
  /** Messages sent from this device, until their `user_message` entry arrives. */
  readonly outbox = new SvelteMap<AgentId, OutgoingMessage[]>();
  /**
   * By the chat a message was sent to from this device, the chat it arrived in instead; until
   * `forgetContinuation`.
   */
  readonly continuedIn = new SvelteMap<AgentId, AgentId>();
  /** Last failed command per agent, shown in its chat until dismissed. */
  readonly errors = new SvelteMap<AgentId, string>();
  /** Agents whose transcript has been fetched at least once. */
  readonly loaded = new SvelteSet<AgentId>();
  /** Per agent, the finished turn this device last showed the user. */
  readonly #seen = new SvelteMap<AgentId, Timestamp>();
  readonly #seenSince: Timestamp;

  readonly #gateway: AgentGateway;
  readonly #storage: AgentsStorage;
  readonly #optimistic = new SvelteSet<AgentId>();
  readonly #createdHere = new SvelteSet<AgentId>();
  /** Created here and not yet seen from the server: their messages wait until it has them. */
  readonly #unconfirmed = new SvelteSet<AgentId>();
  /** Forks whose transcript the server has not put in place: their messages wait for it. */
  readonly #forking = new SvelteSet<AgentId>();
  /**
   * Rewinds made here that the server has not done, with their agent and the first `seq` they
   * drop: the chat hides entries from it on, and its messages wait.
   */
  readonly #rewinding = new SvelteMap<RewindId, { agentId: AgentId; fromSeq: number }>();
  /** Per agent, the rewinds this page knows of; one it has not seen drops entries. */
  readonly #rewindsSeen = new SvelteMap<AgentId, SvelteSet<string>>();
  readonly #stopping = new SvelteSet<AgentId>();
  /** Messages another write delivers (`showOutgoing`). */
  readonly #shown = new SvelteSet<MessageId>();
  readonly #loading = new SvelteMap<AgentId, Promise<void>>();
  /** Failed messages that may go through later, e.g. once their machine is back. */
  readonly #unsent = new SvelteSet<MessageId>();
  /** A stream dropped mid-entry: its remaining chunks would show a fragment, so skip them. */
  /** Text chunks received since the last frame, per agent. */
  readonly #pending = new SvelteMap<AgentId, LiveDelta>();
  #flushScheduled = false;
  readonly #brokenDeltas = new SvelteMap<AgentId, EntryId>();

  readonly #onMessageQueued: (agentId: AgentId) => void;

  /** `onMessageQueued` hears of each message the owner writes to a chat, before it is sent. */
  constructor(
    gateway: AgentGateway,
    storage: AgentsStorage,
    onMessageQueued: (agentId: AgentId) => void = () => undefined,
  ) {
    this.#onMessageQueued = onMessageQueued;
    this.#gateway = gateway;
    this.#storage = storage;
    let since: Timestamp | null = null;
    for (const [key, at] of storage.seen.loadAll()) {
      if (key === SEEN_SINCE) since = at;
      else this.#seen.set(key as AgentId, at);
    }
    if (since === null) {
      since = nowTimestamp();
      storage.seen.save(SEEN_SINCE, since);
    }
    this.#seenSince = since;
    for (const [agentId, text] of storage.drafts.loadAll()) {
      this.drafts.set(agentId as AgentId, text);
    }
    for (const [agentId, attachments] of storage.draftAttachments.loadAll()) {
      this.draftAttachments.set(agentId as AgentId, attachments);
    }
    for (const [agentId, choice] of storage.runChoices.loadAll()) {
      this.runChoices.set(agentId as AgentId, choice);
    }
    const stored = storage.outbox.loadAll().map(([, message]) => message);
    for (const { agentId, failed, sent, retryable, ...message } of stored.sort((a, b) =>
      a.createdAt < b.createdAt ? -1 : 1,
    )) {
      const state = failed ? 'failed' : sent === true ? 'sent' : 'sending';
      if (retryable) this.#unsent.add(message.id);
      this.outbox.set(agentId, [...(this.outbox.get(agentId) ?? []), { ...message, state }]);
    }
  }

  /**
   * Sends the messages a previous page left in flight, in order; not those another write
   * delivers (`showOutgoing`). Needs a signed-in session.
   */
  async resume(): Promise<void> {
    await Promise.all(
      [...this.outbox].map(async ([agentId, messages]) => {
        for (const message of messages) {
          if (message.state === 'sending' && !this.#shown.has(message.id)) {
            await this.#deliver(agentId, message);
          }
        }
      }),
    );
  }

  setDraft(agentId: AgentId, text: string): void {
    if (text === '') {
      this.drafts.delete(agentId);
      this.#storage.drafts.remove(agentId);
    } else {
      this.drafts.set(agentId, text);
      this.#storage.drafts.save(agentId, text);
    }
  }

  /**
   * What the chat's next turn runs on, the change of a message on its way included; null before
   * the agent's record arrives.
   */
  appliedRun(agentId: AgentId): RunChoice | null {
    const agent = this.agents.get(agentId);
    return agent ? appliedRun(agent, this.outbox.get(agentId) ?? []) : null;
  }

  /** Holds a model and effort for the chat's next message; the applied ones drop the choice. */
  chooseRun(agentId: AgentId, choice: RunChoice): void {
    const applied = this.appliedRun(agentId);
    if (applied === null || sameRun(choice, applied)) {
      this.runChoices.delete(agentId);
      this.#storage.runChoices.remove(agentId);
    } else {
      const run = { model: choice.model, effort: choice.effort };
      this.runChoices.set(agentId, run);
      this.#storage.runChoices.save(agentId, run);
    }
  }

  /** The last finished turn this device showed the user; turns before it count as seen. */
  seenAt(agentId: AgentId): Timestamp {
    return this.#seen.get(agentId) ?? this.#seenSince;
  }

  /** The user has seen the agent's latest finished turn. */
  markSeen(agentId: AgentId): void {
    const at = this.get(agentId)?.lastActivityAt ?? null;
    if (at === null || at <= this.seenAt(agentId)) return;
    this.#seen.set(agentId, at);
    this.#storage.seen.save(agentId, at);
  }

  /**
   * Adds a board item to the agent's draft message. False when it is attached already or the
   * draft holds `MESSAGE_ATTACHMENTS_MAX` items.
   */
  attachItem(agentId: AgentId, itemId: ItemId): boolean {
    const current = this.draftAttachments.get(agentId) ?? [];
    if (current.some((a) => a.itemId === itemId)) return false;
    if (current.length >= MESSAGE_ATTACHMENTS_MAX) return false;
    this.#setAttachments(agentId, [...current, { itemId }]);
    return true;
  }

  detachItem(agentId: AgentId, itemId: ItemId): void {
    const current = this.draftAttachments.get(agentId) ?? [];
    this.#setAttachments(
      agentId,
      current.filter((a) => a.itemId !== itemId),
    );
  }

  #setAttachments(agentId: AgentId, attachments: readonly MessageAttachment[]): void {
    if (attachments.length === 0) {
      this.draftAttachments.delete(agentId);
      this.#storage.draftAttachments.remove(agentId);
    } else {
      this.draftAttachments.set(agentId, attachments);
      this.#storage.draftAttachments.save(agentId, attachments);
    }
  }

  get(id: AgentId): Agent | undefined {
    return this.agents.get(id);
  }

  /** What the agent needs from the user, as this device sees it. */
  activity(agent: Agent): AgentActivity {
    return agentActivity({
      status: agent.status,
      backgroundJobs: agent.backgroundJobs,
      waitingPrompts: agent.waitingPrompts,
      lastActivityAt: newsEndedAt(agent),
      seenAt: this.seenAt(agent.id),
      pendingPermission: hasPendingPermission(this.entries.get(agent.id) ?? []),
    });
  }

  /** An agent created on this device, shown until the server's version arrives. */
  addLocal(agent: Agent): void {
    this.agents.set(agent.id, agent);
    this.#optimistic.add(agent.id);
    this.#createdHere.add(agent.id);
    this.#unconfirmed.add(agent.id);
  }

  /** Applies a server version unless a newer one is already here. */
  upsert(agent: Agent): void {
    const current = this.agents.get(agent.id);
    const optimistic = this.#optimistic.delete(agent.id);
    if (this.#unconfirmed.delete(agent.id) && !this.#held(agent.id)) {
      void this.#deliverWaiting(agent.id);
    }
    this.#noteRewinds(agent);
    if (current && !optimistic && current.updatedAt > agent.updatedAt) return;
    this.agents.set(agent.id, agent);
    this.#findMoved();
  }

  /**
   * Loads the chats that may have received a sent message in place of the chat it was sent to,
   * whose entries may have been missed while offline. `#merge` drops the message once it is
   * seen there.
   */
  #findMoved(): void {
    const chats = [...this.outbox]
      .filter(([, messages]) => messages.some((m) => m.state === 'sent'))
      .map(([agentId]) => agentId);
    // Grows with each chat that went on in another one itself.
    for (const id of chats) {
      const from = this.agents.get(id);
      if (!from || !goesOnElsewhere(from)) continue;
      for (const agent of this.agents.values()) {
        if (agent.parentAgentId !== id || agent.taskId !== from.taskId) continue;
        if (chats.includes(agent.id)) continue;
        chats.push(agent.id);
        void this.ensureEntries(agent.id);
      }
    }
  }

  forgetContinuation(agentId: AgentId): void {
    this.continuedIn.delete(agentId);
  }

  /**
   * A rewind this page has not seen, made on another device or by an earlier page: drops the
   * entries it left out and fetches the transcript again from there. The first version of an
   * agent only records its rewinds, as its transcript is fetched whole anyway.
   */
  #noteRewinds(agent: Agent): void {
    // An agent saved by an earlier release has no `rewinds`.
    const rewinds = (agent.rewinds as Agent['rewinds'] | undefined) ?? [];
    const seen = this.#rewindsSeen.get(agent.id);
    if (!seen) {
      this.#rewindsSeen.set(agent.id, new SvelteSet(rewinds.map((r) => r.id)));
      return;
    }
    const fresh = rewinds.filter((r) => !seen.has(r.id));
    for (const r of fresh) seen.add(r.id);
    // A rewind made here is shown when its write is saved (`rewindSaved`), from the start of
    // the prompt line the server cut: messages that went in with the one rewound to go too.
    for (const r of fresh) {
      const mine = this.#rewinding.get(r.id);
      if (mine && r.fromSeq < mine.fromSeq) {
        mine.fromSeq = r.fromSeq;
        this.#dropFrom(agent.id, r.fromSeq);
      }
    }
    const others = fresh.filter((r) => !this.#rewinding.has(r.id));
    if (others.length === 0) return;
    if (!this.loaded.has(agent.id) && !this.#loading.has(agent.id)) return;
    this.#reloadFrom(agent.id, Math.min(...others.map((r) => r.fromSeq)));
  }

  /**
   * Drops the owner's message `entryId` and everything after it from the chat at once, and
   * puts the message's text and items back in the composer, before what it holds. Returns the
   * message's `seq`; null when it is no stored message of the owner's.
   */
  rewind(agentId: AgentId, rewindId: RewindId, entryId: EntryId): number | null {
    const entry = this.entries.get(agentId)?.find((e) => e.id === entryId);
    if (entry?.kind !== 'user_message' || isProvisionalSeq(entry.seq)) return null;
    this.awaitRewind(agentId, rewindId, entry.seq);
    this.#dropFrom(agentId, entry.seq);
    const { text, attachments } = forkDraft(entry);
    const current = (this.drafts.get(agentId) ?? '').trim();
    this.setDraft(agentId, [text, current].filter((t) => t !== '').join('\n\n'));
    const kept = this.draftAttachments.get(agentId) ?? [];
    const added = attachments.filter((a) => !kept.some((k) => k.itemId === a.itemId));
    this.#setAttachments(agentId, [...added, ...kept].slice(0, MESSAGE_ATTACHMENTS_MAX));
    return entry.seq;
  }

  /**
   * The rewind is waiting for the server, also one a previous page left: the chat hides entries
   * from `fromSeq` on, and its messages wait until `rewindSaved` or `rewindFailed`.
   */
  awaitRewind(agentId: AgentId, rewindId: RewindId, fromSeq: number): void {
    this.#rewinding.set(rewindId, { agentId, fromSeq });
  }

  /** The server cut the conversation: fetches the transcript from there and sends what waited. */
  rewindSaved(agentId: AgentId, rewindId: RewindId, fromSeq: number): void {
    const local = this.#rewinding.get(rewindId)?.fromSeq ?? fromSeq;
    this.#rewinding.delete(rewindId);
    // Until the agent with the rewind arrives, its cut may start earlier on the message's line:
    // `#noteRewinds` reloads from there then.
    this.#reloadFrom(agentId, Math.min(fromSeq, local));
    if (!this.#held(agentId)) void this.#deliverWaiting(agentId);
  }

  /**
   * The server refused the rewind: the entries it hid come back, the composer keeps the
   * message, and what waited is sent.
   */
  rewindFailed(agentId: AgentId, rewindId: RewindId, fromSeq: number, error: unknown): void {
    this.#rewinding.delete(rewindId);
    this.errors.set(agentId, `Couldn't rewind: ${errorMessage(error)}`);
    const running = this.#loading.get(agentId) ?? Promise.resolve();
    void running.then(() => this.#fetchFrom(agentId, fromSeq - 1));
    if (!this.#held(agentId)) void this.#deliverWaiting(agentId);
  }

  /** The first `seq` a rewind of the agent waiting for the server hides; null when none waits. */
  #rewindFloor(agentId: AgentId): number | null {
    let floor: number | null = null;
    for (const r of this.#rewinding.values()) {
      if (r.agentId === agentId && (floor === null || r.fromSeq < floor)) floor = r.fromSeq;
    }
    return floor;
  }

  #dropFrom(agentId: AgentId, fromSeq: number): void {
    const list = this.entries.get(agentId);
    if (list?.some((e) => e.seq >= fromSeq)) {
      this.entries.set(
        agentId,
        list.filter((e) => e.seq < fromSeq),
      );
    }
    this.#pending.delete(agentId);
    this.deltas.delete(agentId);
  }

  /**
   * Drops entries from `fromSeq` on and fetches them again, after any load in flight, which may
   * bring back what was dropped.
   */
  #reloadFrom(agentId: AgentId, fromSeq: number): void {
    this.#dropFrom(agentId, fromSeq);
    const running = this.#loading.get(agentId) ?? Promise.resolve();
    void running.then(() => {
      this.#dropFrom(agentId, fromSeq);
      return this.#fetchFrom(agentId, fromSeq - 1);
    });
  }

  /** Its messages wait: the server lacks the agent, its fork or a rewind made here. */
  #held(agentId: AgentId): boolean {
    return (
      this.#unconfirmed.has(agentId) ||
      this.#forking.has(agentId) ||
      this.#rewindFloor(agentId) !== null
    );
  }

  /**
   * The chat is a fork the server has not finished: its messages wait until `forkSaved`, so
   * the first one never starts the agent before it holds the original conversation.
   */
  awaitFork(agentId: AgentId): void {
    this.#forking.add(agentId);
  }

  /** The fork's transcript is in place: shows it and sends what waited for it. */
  forkSaved(agentId: AgentId): void {
    if (!this.#forking.delete(agentId)) return;
    // A load that started before the fork was done may come back empty: fetch after it.
    const running = this.#loading.get(agentId) ?? Promise.resolve();
    void running.then(() => this.#fetchFrom(agentId, 0));
    if (!this.#held(agentId)) void this.#deliverWaiting(agentId);
  }

  /** Sends, in order, the messages that waited for the server to have their agent. */
  async #deliverWaiting(agentId: AgentId): Promise<void> {
    for (const message of this.outbox.get(agentId) ?? []) {
      if (message.state === 'sending' && !this.#shown.has(message.id)) {
        await this.#deliver(agentId, message);
      }
    }
  }

  applyEntry(entry: AgentEntry): void {
    this.#merge(entry.agentId, [entry]);
  }

  /** Gives entries their final seq after a turn and restores `seq` order. */
  applyRekeyed(agentId: AgentId, seqs: readonly { id: string; seq: number }[]): void {
    const list = this.entries.get(agentId);
    if (!list || !seqs.some((s) => list.some((e) => e.id === s.id))) return;
    this.entries.set(agentId, rekeyEntries(list, seqs));
  }

  /**
   * Appends a streamed chunk; a chunk for another entry starts over. Thinking text is never
   * shown, so only its start is kept. Text chunks are applied once per frame: every change
   * regroups the transcript and parses the live text again.
   */
  applyDelta(agentId: AgentId, delta: LiveDelta): void {
    if (this.#brokenDeltas.get(agentId) === delta.entryId) return;
    // A rewind waiting for the server stops the turn that streams it.
    if (this.#rewindFloor(agentId) !== null) return;
    this.#brokenDeltas.delete(agentId);
    if (delta.kind === 'thinking') {
      this.#pending.delete(agentId);
      const current = this.deltas.get(agentId);
      if (current?.entryId !== delta.entryId || current.kind !== 'thinking') {
        this.deltas.set(agentId, { ...delta, text: '' });
      }
      return;
    }
    const queued = this.#pending.get(agentId);
    if (queued?.entryId === delta.entryId) {
      this.#pending.set(agentId, { ...queued, text: queued.text + delta.text });
      return;
    }
    this.#flushDelta(agentId);
    this.#pending.set(agentId, { ...delta });
    this.#scheduleFlush();
  }

  #scheduleFlush(): void {
    if (this.#flushScheduled) return;
    this.#flushScheduled = true;
    const run = () => {
      this.#flushScheduled = false;
      for (const agentId of [...this.#pending.keys()]) this.#flushDelta(agentId);
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  #flushDelta(agentId: AgentId): void {
    const queued = this.#pending.get(agentId);
    if (!queued) return;
    this.#pending.delete(agentId);
    const current = this.deltas.get(agentId);
    const text = current?.entryId === queued.entryId ? current.text + queued.text : queued.text;
    this.deltas.set(agentId, { ...queued, text });
  }

  /** Highest stored `seq` for the agent, 0 when none is loaded. */
  lastSeq(agentId: AgentId): number {
    return this.entries.get(agentId)?.at(-1)?.seq ?? 0;
  }

  /** Fetches the whole transcript the first time a chat is shown. */
  ensureEntries(agentId: AgentId): Promise<void> {
    if (this.loaded.has(agentId)) return Promise.resolve();
    // Created on this device and not saved yet: there is nothing to fetch.
    if (this.#createdHere.has(agentId)) {
      this.loaded.add(agentId);
      return Promise.resolve();
    }
    return this.#fetchFrom(agentId, 0);
  }

  /**
   * After the event stream reconnects: fetch what was missed for every transcript on screen in
   * the project. Starts before the oldest entry that may have changed in place, and drops
   * any half-streamed text, since deltas are never replayed. Transcripts whose load failed are
   * fetched again from the start.
   */
  resync(projectId: ProjectId): void {
    for (const [agentId, error] of this.errors) {
      if (this.loaded.has(agentId) || !error.startsWith(LOAD_ERROR)) continue;
      if (this.agents.get(agentId)?.projectId === projectId) void this.#fetchFrom(agentId, 0);
    }
    for (const agentId of this.loaded) {
      if (this.agents.get(agentId)?.projectId !== projectId) continue;
      this.#flushDelta(agentId);
      const delta = this.deltas.get(agentId);
      if (delta) {
        this.#brokenDeltas.set(agentId, delta.entryId);
        this.deltas.delete(agentId);
      }
      void this.#fetchFrom(agentId, resyncCursor(this.entries.get(agentId) ?? []));
    }
  }

  /** Changes title, model, effort or account at once; restores them if the server refuses. */
  async configure(agentId: AgentId, patch: Partial<AgentConfigFields>): Promise<void> {
    const current = this.agents.get(agentId);
    if (!current) return;
    const fields = definedFields(patch);
    const keys = Object.keys(fields) as (keyof AgentConfigFields)[];
    if (keys.every((k) => current[k] === fields[k])) return;
    this.agents.set(agentId, { ...current, ...fields });
    this.#optimistic.add(agentId);
    try {
      this.upsert(await this.#gateway.update(agentId, fields));
      this.errors.delete(agentId);
    } catch (error) {
      const now = this.agents.get(agentId);
      if (now) {
        const restored = Object.fromEntries(keys.map((k) => [k, current[k]]));
        this.agents.set(agentId, { ...now, ...restored });
      }
      this.errors.set(agentId, `Couldn't change the agent: ${errorMessage(error)}`);
    }
  }

  /**
   * Shows the message at once and sends it with the draft's attachments, which it takes out of
   * the draft; the host runs it after any running turn. The first message of a chat that waits
   * on a pickup starts it, with the old chat's context, and may be empty. A fork's note goes
   * with its first message out of sight.
   */
  send(agentId: AgentId, text: string): void {
    const waiting = this.agents.get(agentId)?.pendingPickup;
    const pickup = waiting?.fork === true ? null : waiting;
    const first = (this.outbox.get(agentId) ?? []).length === 0;
    const chosen = this.runChoices.get(agentId);
    const applied = this.appliedRun(agentId);
    const run = chosen && applied && !sameRun(chosen, applied) ? chosen : undefined;
    const message: OutgoingMessage = {
      id: newMessageId(),
      text,
      createdAt: nowTimestamp(),
      attachments: this.draftAttachments.get(agentId) ?? [],
      state: 'sending',
      ...(pickup && first && { pickedUpFrom: { itemId: pickup.itemId, title: pickup.title } }),
      ...(run && { run }),
    };
    this.#setAttachments(agentId, []);
    this.#queue(agentId, message);
    if (chosen) this.chooseRun(agentId, chosen);
  }

  /**
   * Asks the agent for a handoff turn now. The request shows at once and goes like a message:
   * kept across reloads, retried with the same id, run after any running turn. Its reply offers
   * to pick up in a new chat.
   */
  handOff(agentId: AgentId, messageId: MessageId = newMessageId()): void {
    this.#queue(agentId, {
      id: messageId,
      text: '',
      createdAt: nowTimestamp(),
      attachments: [],
      state: 'sending',
      handoff: true,
    });
  }

  #queue(agentId: AgentId, message: OutgoingMessage): void {
    this.#onMessageQueued(agentId);
    this.markSeen(agentId);
    this.outbox.set(agentId, [...(this.outbox.get(agentId) ?? []), message]);
    this.#store(agentId, message);
    void this.#deliver(agentId, message);
  }

  /** Adds text and attachments to the chat's composer, after what it holds. */
  addToDraft(
    agentId: AgentId,
    { text, attachments }: { text: string; attachments: readonly MessageAttachment[] },
  ): void {
    const current = (this.drafts.get(agentId) ?? '').trim();
    this.setDraft(agentId, [current, text.trim()].filter((t) => t !== '').join('\n\n'));
    const kept = this.draftAttachments.get(agentId) ?? [];
    const added = attachments.filter((a) => !kept.some((k) => k.itemId === a.itemId));
    this.#setAttachments(agentId, [...kept, ...added].slice(0, MESSAGE_ATTACHMENTS_MAX));
  }

  /** Takes the composer's text and attachments out of the chat, for a message sent elsewhere. */
  takeDraft(agentId: AgentId): { text: string; attachments: readonly MessageAttachment[] } {
    const text = (this.drafts.get(agentId) ?? '').trim();
    const attachments = this.draftAttachments.get(agentId) ?? [];
    this.setDraft(agentId, '');
    this.#setAttachments(agentId, []);
    return { text, attachments };
  }

  /**
   * Shows a message another write delivers (a pickup, saved and retried by the board's queue)
   * until its entry arrives.
   */
  showOutgoing(agentId: AgentId, message: OutgoingMessage): void {
    const shown = this.outbox.get(agentId) ?? [];
    const stored = this.entries.get(agentId)?.some((e) => e.id === (message.id as string)) ?? false;
    if (stored || shown.some((m) => m.id === message.id)) return;
    this.#shown.add(message.id);
    this.outbox.set(agentId, [...shown, message]);
  }

  /**
   * The server refused a fork: what the fork's composer and messages hold goes into the
   * original chat's composer.
   */
  forkFailed(fromAgentId: AgentId, agentId: AgentId, error: unknown): void {
    this.#forking.delete(agentId);
    this.#moveToComposer(fromAgentId, agentId, { text: '', attachments: [] });
    this.errors.set(fromAgentId, `Couldn't fork the chat: ${errorMessage(error)}`);
  }

  /**
   * The server refused a pickup: what the new chat's composer and messages hold goes back into
   * the old chat's composer, with the message of an op an earlier release saved.
   */
  pickUpFailed(fromAgentId: AgentId, input: PickUpAgentInput, error: unknown): void {
    const first = { text: input.text ?? '', attachments: input.attachments ?? [] };
    this.#moveToComposer(fromAgentId, input.agentId, first, input.messageId);
    this.errors.set(fromAgentId, `Couldn't pick up in a new chat: ${errorMessage(error)}`);
  }

  /**
   * Moves what the new chat `agentId` holds (`first`, its unsent messages but `sent`, its
   * composer) into `fromAgentId`'s composer.
   */
  #moveToComposer(
    fromAgentId: AgentId,
    agentId: AgentId,
    first: { text: string; attachments: readonly MessageAttachment[] },
    sent?: MessageId,
  ): void {
    const messages = this.outbox.get(agentId) ?? [];
    this.outbox.delete(agentId);
    for (const m of messages) this.#storage.outbox.remove(m.id);
    const draft = this.takeDraft(agentId);
    const parts = [first, ...messages.filter((m) => m.id !== sent), draft];
    this.addToDraft(fromAgentId, {
      text: parts
        .map((p) => p.text.trim())
        .filter((t) => t !== '')
        .join('\n\n'),
      attachments: parts.flatMap((p) => p.attachments),
    });
  }

  /** Sends a failed message again with the same id, so the server never runs it twice. */
  retry(agentId: AgentId, messageId: MessageId): void {
    const message = this.outbox.get(agentId)?.find((m) => m.id === messageId);
    if (message?.state !== 'failed') return;
    void this.#deliver(agentId, message);
  }

  /** Takes a failed handoff request out of the chat, so it is never sent. */
  discard(agentId: AgentId, messageId: MessageId): void {
    const list = this.outbox.get(agentId) ?? [];
    const message = list.find((m) => m.id === messageId);
    if (message?.state !== 'failed' || message.handoff !== true) return;
    this.#unsent.delete(messageId);
    this.#storage.outbox.remove(messageId);
    const rest = list.filter((m) => m.id !== messageId);
    if (rest.length > 0) this.outbox.set(agentId, rest);
    else this.outbox.delete(agentId);
    if (this.errors.get(agentId)?.startsWith(HANDOFF_FAILED)) this.errors.delete(agentId);
  }

  /** Sends again the messages of matching agents that failed for a reason that may have passed. */
  retryUnsent(matches: (agentId: AgentId) => boolean): void {
    for (const [agentId, messages] of this.outbox) {
      if (!matches(agentId)) continue;
      for (const message of messages) {
        if (message.state === 'failed' && this.#unsent.has(message.id)) {
          void this.#deliver(agentId, message);
        }
      }
    }
  }

  /** The entries of the sub-agent run that tool call `toolUseId` started; not kept in the store. */
  listStepEntries(agentId: AgentId, toolUseId: string): Promise<AgentEntry[]> {
    return this.#gateway.listStepEntries(agentId, toolUseId);
  }

  /** A repeated tap while a Stop is on its way sends nothing. */
  async interrupt(agentId: AgentId): Promise<void> {
    if (this.#stopping.has(agentId)) return;
    this.#stopping.add(agentId);
    try {
      await this.#gateway.interrupt(agentId);
    } catch (error) {
      this.errors.set(agentId, `Couldn't stop the agent: ${errorMessage(error)}`);
    } finally {
      this.#stopping.delete(agentId);
    }
  }

  /**
   * Shows the decision at once; reopens the request if the server refuses it. `answers` go with
   * allowing an `AskUserQuestion` call. True once the server has taken it.
   */
  async decide(
    agentId: AgentId,
    requestId: PermissionRequestId,
    decision: 'allow' | 'deny',
    answers?: QuestionAnswers,
  ): Promise<boolean> {
    const request = this.entries
      .get(agentId)
      ?.find((e) => e.kind === 'permission_request' && e.requestId === requestId);
    if (request?.kind !== 'permission_request' || request.decision !== 'pending') return false;
    const decided: AgentEntry = {
      ...request,
      decision: decision === 'allow' ? 'allowed' : 'denied',
      answers: answers ?? null,
    };
    this.#merge(agentId, [decided]);
    try {
      await this.#gateway.decide(agentId, requestId, { decision, ...(answers && { answers }) });
      return true;
    } catch (error) {
      // Only undo our own guess; a server version that arrived meanwhile stays.
      const now = this.entries.get(agentId)?.find((e) => e.id === request.id);
      if (now === decided) this.#merge(agentId, [request]);
      this.errors.set(agentId, `Couldn't send the decision: ${errorMessage(error)}`);
      return false;
    }
  }

  /** Shows a problem in the agent's chat until dismissed. */
  showError(agentId: AgentId, message: string): void {
    this.errors.set(agentId, message);
  }

  dismissError(agentId: AgentId): void {
    this.errors.delete(agentId);
  }

  async #deliver(agentId: AgentId, message: OutgoingMessage): Promise<void> {
    this.#setOutgoing(agentId, message.id, 'sending');
    this.#unsent.delete(message.id);
    if (this.#held(agentId)) return;
    try {
      await this.#gateway.sendMessage(agentId, {
        messageId: message.id,
        text: message.text,
        attachments: [...message.attachments],
        ...(message.handoff === true && { handoff: true }),
        ...(message.pickedUpFrom && { continuePickup: true }),
        ...(message.run && { model: message.run.model, effort: message.run.effort }),
      });
      this.#setOutgoing(agentId, message.id, 'sent');
      const agent = this.agents.get(agentId);
      const waits = this.outbox.get(agentId)?.some((m) => m.id === message.id) === true;
      // A handoff request stays with its chat, which may already have one.
      if (waits && agent && goesOnElsewhere(agent) && message.handoff !== true) {
        // Its entry may take a whole handoff turn: until then a reload still shows it.
        this.#store(agentId, { ...message, state: 'sent' });
        this.#findMoved();
      } else {
        this.#storage.outbox.remove(message.id);
      }
    } catch (error) {
      this.#setOutgoing(agentId, message.id, 'failed');
      if (isRetryable(error)) this.#unsent.add(message.id);
      this.#store(agentId, { ...message, state: 'failed' });
      const what = message.handoff === true ? HANDOFF_FAILED : "Couldn't send the message";
      this.errors.set(agentId, `${what}: ${errorMessage(error)}`);
    }
  }

  #store(
    agentId: AgentId,
    { id, text, attachments, createdAt, state, handoff, pickedUpFrom, run }: OutgoingMessage,
  ): void {
    const failed = state === 'failed';
    const retryable = this.#unsent.has(id);
    this.#storage.outbox.save(id, {
      agentId,
      id,
      text,
      attachments,
      createdAt,
      failed,
      ...(state === 'sent' && { sent: true }),
      retryable,
      ...(handoff === true && { handoff }),
      ...(pickedUpFrom && { pickedUpFrom }),
      ...(run && { run }),
    });
  }

  #setOutgoing(agentId: AgentId, id: MessageId, state: OutgoingMessage['state']): void {
    const list = this.outbox.get(agentId);
    if (!list?.some((m) => m.id === id)) return;
    this.outbox.set(
      agentId,
      list.map((m) => (m.id === id ? { ...m, state } : m)),
    );
  }

  async #fetchFrom(agentId: AgentId, after: number): Promise<void> {
    const running = this.#loading.get(agentId);
    if (running) return running;
    const load = (async () => {
      try {
        let cursor = after;
        let attempt = 0;
        for (;;) {
          let page: AgentEntry[];
          try {
            page = await this.#gateway.listEntries(agentId, cursor);
          } catch (error) {
            if (!isBrieflyAway(error) || attempt >= HOST_RETRY_MAX) throw error;
            attempt += 1;
            await new Promise((resolve) => setTimeout(resolve, reconnectDelay(attempt)));
            continue;
          }
          attempt = 0;
          this.#merge(agentId, page);
          const last = page.at(-1);
          if (!last || page.length < ENTRIES_PAGE_MAX) break;
          cursor = last.seq;
        }
        this.loaded.add(agentId);
        if (this.errors.get(agentId)?.startsWith(LOAD_ERROR)) this.errors.delete(agentId);
      } catch (error) {
        console.warn('Loading the transcript failed', error);
        this.errors.set(agentId, `${LOAD_ERROR}${errorMessage(error)}`);
      } finally {
        this.#loading.delete(agentId);
      }
    })();
    this.#loading.set(agentId, load);
    return load;
  }

  #merge(agentId: AgentId, all: readonly AgentEntry[]): void {
    // While a rewind waits for the server, what it drops stays out, e.g. the stopping turn.
    const floor = this.#rewindFloor(agentId);
    const incoming = floor === null ? all : all.filter((e) => e.seq < floor);
    if (incoming.length === 0) return;
    this.entries.set(agentId, mergeEntries(this.entries.get(agentId) ?? [], incoming));
    this.#flushDelta(agentId);
    const delta = this.deltas.get(agentId);
    if (delta && incoming.some((e) => e.id === delta.entryId)) this.deltas.delete(agentId);
    const echoed: string[] = incoming.filter((e) => e.kind === 'user_message').map((e) => e.id);
    if (echoed.length === 0) return;
    for (const [sentTo, outbox] of [...this.outbox]) {
      const arrived = outbox.filter((m) => echoed.includes(m.id));
      if (arrived.length === 0) continue;
      for (const m of arrived) this.#storage.outbox.remove(m.id);
      const rest = outbox.filter((m) => !echoed.includes(m.id));
      if (rest.length > 0) this.outbox.set(sentTo, rest);
      else this.outbox.delete(sentTo);
      if (sentTo !== agentId) this.continuedIn.set(sentTo, agentId);
    }
  }
}
