import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { EventPublisher } from '@modelboard/core';
import type {
  AccountRef,
  WorkerSlotState,
  WorkerStreamMessage,
  WorkerTaskSignal,
  WorkerToolResult,
  ProjectEvent,
  ProjectId,
  Timestamp,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import type { ToolOutcome } from '../runtime/agent-runtime.ts';
import type { SlotRequest, TurnSlotSource } from '../sessions/turn-slots.ts';

/** One agent host reading the worker's event stream. */
export interface HostSubscriber {
  send: (message: WorkerStreamMessage) => void;
}

interface PendingCall {
  subscriber: HostSubscriber;
  resolve: (outcome: ToolOutcome) => void;
}

export interface HostChannelOptions {
  logger: Logger;
  /** How long a slot request waits for the host's first answer before the turn counts as queued. */
  slotAnswerMs?: number;
  toolCallTimeoutMs?: number;
  /**
   * On a machine in runner mode, task signals go to the machine's outbox, for the hub to read,
   * instead of the event stream. The mode is on while `modeFile` exists; it is checked on every
   * signal, so a worker started before the move switches over without a restart.
   */
  outbox?: { modeFile: string; append: (signal: WorkerTaskSignal) => Promise<void> };
}

/** Task signals kept for the next host; the oldest go first beyond this. */
const UNSENT_MAX = 500;

const HOST_UNAVAILABLE =
  'The Modelboard agent host is not available right now (it may be restarting). Try again in a ' +
  'minute.';
const HOST_LOST =
  'The Modelboard agent host restarted before it answered. Agents may or may not have been ' +
  'opened; check the board before trying again.';

/**
 * Everything a worker sends the agent host over its event stream: project events, requests for
 * a turn slot, and tool calls the host runs. With no host connected, events are dropped (the api
 * refetches when the host comes back), slot requests wait for the next host, and tool calls fail
 * with a message the model can read.
 */
export class HostChannel implements EventPublisher, TurnSlotSource {
  readonly #o: Required<Omit<HostChannelOptions, 'outbox'>> & Pick<HostChannelOptions, 'outbox'>;
  /** Oldest first; normally one, two while a restarted host takes over. */
  readonly #subscribers: HostSubscriber[] = [];
  readonly #calls = new Map<string, PendingCall>();
  #slot: WorkerSlotState = 'none';
  readonly #unsent: WorkerTaskSignal[] = [];
  /** Outbox writes in flight, in order. */
  #writes: Promise<void> = Promise.resolve();
  #firstAnswer: ((granted: boolean) => void) | null = null;
  #grant: ((granted: boolean) => void) | null = null;

  constructor(options: HostChannelOptions) {
    this.#o = { slotAnswerMs: 3_000, toolCallTimeoutMs: 120_000, ...options };
  }

  get slotState(): WorkerSlotState {
    return this.#slot;
  }

  get pendingCalls(): number {
    return this.#calls.size;
  }

  /** Adds a host and sends it the task signals no host heard; returns its removal. */
  subscribe(subscriber: HostSubscriber): () => void {
    this.#subscribers.push(subscriber);
    for (const signal of this.#unsent.splice(0)) this.#broadcast({ type: 'task', signal });
    return () => {
      const index = this.#subscribers.indexOf(subscriber);
      if (index >= 0) this.#subscribers.splice(index, 1);
      for (const [callId, call] of this.#calls) {
        if (call.subscriber !== subscriber) continue;
        this.#calls.delete(callId);
        call.resolve({ text: HOST_LOST, isError: true });
      }
    };
  }

  publish(projectId: ProjectId, event: ProjectEvent): void {
    this.#broadcast({ type: 'event', event: { projectId, event } });
  }

  /**
   * Something for the host to record on the agent's task. Kept, in order, while no host is
   * connected (the host restarts on deploys while workers go on) and sent to the next one.
   */
  sendTask(signal: WorkerTaskSignal): void {
    if (this.outboxMode) {
      // The first time, the signals no host heard go first.
      for (const queued of [...this.#unsent.splice(0), signal]) this.#toOutbox(queued);
      return;
    }
    if (this.#broadcast({ type: 'task', signal })) return;
    if (this.#unsent.length >= UNSENT_MAX) this.#unsent.shift();
    this.#unsent.push(signal);
  }

  /**
   * A turn failed at the account's usage limit. Only a connected host can act on it, so it is
   * not kept; a machine's worker does not send it, as its accounts are the machine's own.
   */
  sendTurnLimit(resetsAt: Timestamp | null, account: AccountRef | null): void {
    if (this.outboxMode) return;
    this.#broadcast({ type: 'turn_limit', resetsAt, account });
  }

  /** Whether task signals go to the outbox. */
  get outboxMode(): boolean {
    const outbox = this.#o.outbox;
    return outbox !== undefined && existsSync(outbox.modeFile);
  }

  /** Resolves once every signal sent so far is in the outbox. */
  flush(): Promise<void> {
    return this.#writes;
  }

  #toOutbox(signal: WorkerTaskSignal): void {
    const append = this.#o.outbox?.append;
    if (!append) return;
    this.#writes = this.#writes.then(() =>
      append(signal).catch((err: unknown) => {
        this.#o.logger.warn(
          { err, kind: signal.kind },
          'writing a task signal to the outbox failed',
        );
      }),
    );
  }

  acquire(): Promise<SlotRequest> {
    this.#slot = 'waiting';
    let resolveGranted!: (granted: boolean) => void;
    const granted = new Promise<boolean>((resolve) => {
      resolveGranted = resolve;
    });
    this.#grant = resolveGranted;
    const cancel = (): void => {
      if (this.#grant !== resolveGranted) return;
      this.#grant = null;
      this.#firstAnswer?.(false);
      this.#setSlot('none');
      resolveGranted(false);
    };
    return new Promise((resolve) => {
      const answer = (immediate: boolean): void => {
        clearTimeout(timer);
        this.#firstAnswer = null;
        resolve({ immediate, granted, cancel });
      };
      this.#firstAnswer = answer;
      const timer = setTimeout(() => {
        answer(false);
      }, this.#o.slotAnswerMs);
      timer.unref();
      if (!this.#broadcast({ type: 'slot', state: 'waiting' })) answer(false);
    });
  }

  release(): void {
    if (this.#slot === 'held') this.#setSlot('none');
  }

  /** The host's answer to the slot request. */
  answerSlot(granted: boolean): void {
    if (this.#slot !== 'waiting') {
      // Granted after the request was withdrawn: give it straight back.
      if (granted && this.#slot === 'none') this.#broadcast({ type: 'slot', state: 'none' });
      return;
    }
    if (!granted) {
      this.#firstAnswer?.(false);
      return;
    }
    this.#slot = 'held';
    const grant = this.#grant;
    this.#grant = null;
    this.#firstAnswer?.(true);
    grant?.(true);
  }

  /** Asks the newest host to run a tool for this worker's agent, in a turn at `hops`. */
  callTool(
    name: string,
    args: unknown,
    hops = 0,
    timeoutMs = this.#o.toolCallTimeoutMs,
  ): Promise<ToolOutcome> {
    const subscriber = this.#subscribers.at(-1);
    if (!subscriber) return Promise.resolve({ text: HOST_UNAVAILABLE, isError: true });
    const callId = randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.#calls.delete(callId)) resolve({ text: HOST_LOST, isError: true });
      }, timeoutMs);
      timer.unref();
      this.#calls.set(callId, {
        subscriber,
        resolve: (outcome) => {
          clearTimeout(timer);
          resolve(outcome);
        },
      });
      subscriber.send({ type: 'tool_call', callId, name, args, hops });
    });
  }

  /** False when no such call is waiting. */
  answerTool(callId: string, result: WorkerToolResult): boolean {
    const call = this.#calls.get(callId);
    if (!call) return false;
    this.#calls.delete(callId);
    call.resolve({
      text: result.text,
      ...(result.isError !== undefined && { isError: result.isError }),
    });
    return true;
  }

  #setSlot(state: WorkerSlotState): void {
    this.#slot = state;
    this.#broadcast({ type: 'slot', state });
  }

  /** False when no host is connected. */
  #broadcast(message: WorkerStreamMessage): boolean {
    for (const subscriber of this.#subscribers) {
      try {
        subscriber.send(message);
      } catch (err) {
        this.#o.logger.warn({ err }, 'writing to the host stream failed');
      }
    }
    return this.#subscribers.length > 0;
  }
}
