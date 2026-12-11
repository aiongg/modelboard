import type { WorkspaceEvent, WorkspaceId } from '@modelboard/shared';
import type { ConnectWorkspaceEvents, WorkspaceEventStream } from '../ports/workspaceEvents.ts';
import type { AgentsStore } from '../state/agentsStore.svelte.ts';
import type { BoardStore, BoardStores } from '../state/boardStore.svelte.ts';

/** Routes one workspace event into the stores. */
export const dispatchWorkspaceEvent = (
  event: WorkspaceEvent,
  board: BoardStore,
  agents: AgentsStore,
): void => {
  switch (event.type) {
    case 'board.item_upserted':
      board.applyRemoteItem(event.item);
      return;
    case 'board.item_deleted':
      board.applyRemoteDelete(event.itemId);
      return;
    case 'workspace.upserted':
      // Tabs come from the chat-activity feed, which hears of every workspace.
      return;
    case 'agent.upserted':
      agents.upsert(event.agent);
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
 * Keeps the shown workspace live. Only one stream is open: switching tabs closes the old one,
 * and the cached board of a background tab is refreshed when it is shown again. Every
 * (re)connect refetches the snapshot and the loaded transcripts, since events sent while
 * disconnected are lost.
 */
export class RealtimeSync {
  readonly #boards: BoardStores;
  readonly #agents: AgentsStore;
  readonly #connect: ConnectWorkspaceEvents;
  readonly #onConnect: () => void;
  #workspaceId: WorkspaceId | null = null;
  #stream: WorkspaceEventStream | null = null;

  constructor(
    boards: BoardStores,
    agents: AgentsStore,
    connect: ConnectWorkspaceEvents,
    onConnect: () => void,
  ) {
    this.#boards = boards;
    this.#agents = agents;
    this.#connect = connect;
    this.#onConnect = onConnect;
  }

  follow(workspaceId: WorkspaceId | null): void {
    if (workspaceId === this.#workspaceId) return;
    this.#stream?.close();
    this.#stream = null;
    if (this.#workspaceId) this.#boards.get(this.#workspaceId).streamClosed();
    this.#workspaceId = workspaceId;
    if (!workspaceId) return;
    const board = this.#boards.get(workspaceId);
    this.#stream = this.#connect(workspaceId, {
      onOpen: () => {
        board.streamOpened();
        this.#agents.resync(workspaceId);
        this.#onConnect();
      },
      onEvent: (event) => {
        dispatchWorkspaceEvent(event, board, this.#agents);
      },
    });
  }

  dispose(): void {
    this.follow(null);
  }
}
