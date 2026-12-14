import {
  apiPaths,
  BoardItemResponse,
  BoardSnapshotResponse,
  CreateAgentResponse,
  ForkAgentResponse,
  PickUpAgentResponse,
} from '@modelboard/shared';
import type { BoardGateway } from '../ports/boardGateway.ts';
import type { MachineRoutes } from '../ports/machines.ts';
import type { HttpClient } from './httpClient.ts';

/** The server answers a fork once the agent host has copied its conversation (up to 60 s). */
const FORK_TIMEOUT_MS = 65_000;

/** Ids the client makes are learned before the request leaves, so a retry after a reload finds them. */
export const createHttpBoardGateway = (http: HttpClient, routes?: MachineRoutes): BoardGateway => ({
  async getSnapshot(projectId) {
    const snapshot = await http.get(apiPaths.projectBoard(projectId), BoardSnapshotResponse);
    routes?.follow(projectId, [
      snapshot.board.id,
      ...snapshot.items.map((i) => i.id),
      ...snapshot.agents.map((a) => a.id),
    ]);
    return snapshot;
  },
  async createItem(boardId, input) {
    routes?.follow(boardId, [input.id]);
    return (await http.post(apiPaths.boardItems(boardId), input, BoardItemResponse)).item;
  },
  createAgent(projectId, input) {
    routes?.follow(projectId, [input.agentId]);
    return http.post(apiPaths.projectAgents(projectId), input, CreateAgentResponse);
  },
  pickUpAgent(fromAgentId, input) {
    routes?.follow(fromAgentId, [input.agentId]);
    return http.post(apiPaths.agentPickup(fromAgentId), input, PickUpAgentResponse);
  },
  forkAgent(fromAgentId, input) {
    routes?.follow(fromAgentId, [input.agentId]);
    return http
      .withTimeout(FORK_TIMEOUT_MS)
      .post(apiPaths.agentFork(fromAgentId), input, ForkAgentResponse);
  },
  async updateItem(itemId, patch) {
    return (await http.patch(apiPaths.item(itemId), patch, BoardItemResponse)).item;
  },
  deleteItem: (itemId) => http.delete(apiPaths.item(itemId)),
});
