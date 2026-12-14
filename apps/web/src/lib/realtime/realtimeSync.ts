import type { MachineId, ProjectEvent, ProjectId } from '@modelboard/shared';
import type { ConnectProjectEvents, ProjectEventStream } from '../ports/projectEvents.ts';
import type { AgentsStore } from '../state/agentsStore.svelte.ts';
import type { AsksStore } from '../state/asksStore.svelte.ts';
import type { BoardStore, BoardStores } from '../state/boardStore.svelte.ts';
import type { TasksStore } from '../state/tasksStore.svelte.ts';

/** The task stores a project's events also reach; the task feed carries the same changes. */
export interface TaskSinks {
  readonly tasks: TasksStore;
  readonly asks: AsksStore;
  /** The machine the shown project lives on. */
  readonly machineOf: (projectId: ProjectId) => MachineId | null;
}

/** Routes one project event into the stores. */
export const dispatchProjectEvent = (
  event: ProjectEvent,
  board: BoardStore,
  agents: AgentsStore,
  sinks: TaskSinks,
): void => {
  switch (event.type) {
    case 'task.upserted':
      sinks.tasks.applyTask(event.task);
      return;
    case 'ask.upserted':
      sinks.asks.upsert(event.ask, sinks.machineOf(board.projectId));
      return;
    case 'task.event':
      sinks.tasks.applyJournal(event.event);
      return;
    case 'task.catchup':
      sinks.tasks.applyCatchup(event.catchup);
      return;
    case 'board.item_upserted':
      board.applyRemoteItem(event.item);
      sinks.tasks.applyCard(event.item);
      return;
    case 'card.upserted':
      sinks.tasks.applyCard(event.item);
      return;
    case 'board.item_deleted':
      board.applyRemoteDelete(event.itemId);
      sinks.tasks.applyCardDelete(event.itemId);
      return;
    case 'project.upserted':
      // Tabs come from the chat-activity feed, which hears of every project.
      return;
    case 'agent.upserted':
      agents.upsert(event.agent);
      sinks.tasks.applyAgent(event.agent);
      return;
    case 'agent.entry':
      agents.applyEntry(event.entry);
      return;
    case 'agent.rekeyed':
      agents.applyRekeyed(event.agentId, event.seqs);
      return;
    case 'agent.delta':
      agents.applyDelta(event.agentId, {
        entryId: event.entryId,
        kind: event.kind,
        text: event.text,
      });
      return;
  }
};

/**
 * Keeps the shown project live. Only one stream is open: switching tabs closes the old one,
 * and the cached board of a background tab is refreshed when it is shown again. Every
 * (re)connect refetches the snapshot and the loaded transcripts, since events sent while
 * disconnected are lost.
 */
export class RealtimeSync {
  readonly #boards: BoardStores;
  readonly #agents: AgentsStore;
  readonly #connect: ConnectProjectEvents;
  readonly #onConnect: () => void;
  readonly #sinks: TaskSinks;
  #projectId: ProjectId | null = null;
  #stream: ProjectEventStream | null = null;

  constructor(
    boards: BoardStores,
    agents: AgentsStore,
    connect: ConnectProjectEvents,
    onConnect: () => void,
    sinks: TaskSinks,
  ) {
    this.#sinks = sinks;
    this.#boards = boards;
    this.#agents = agents;
    this.#connect = connect;
    this.#onConnect = onConnect;
  }

  follow(projectId: ProjectId | null): void {
    if (projectId === this.#projectId) return;
    this.#stream?.close();
    this.#stream = null;
    if (this.#projectId) this.#boards.get(this.#projectId).streamClosed();
    this.#projectId = projectId;
    if (!projectId) return;
    const board = this.#boards.get(projectId);
    this.#stream = this.#connect(projectId, {
      onOpen: () => {
        board.streamOpened();
        this.#agents.resync(projectId);
        this.#onConnect();
      },
      onEvent: (event) => {
        dispatchProjectEvent(event, board, this.#agents, this.#sinks);
      },
    });
  }

  dispose(): void {
    this.follow(null);
  }
}
