import {
  apiPaths,
  BoardItemResponse,
  BoardSnapshotResponse,
  CreateAgentResponse,
  ForkAgentResponse,
  PickUpAgentResponse,
  RewindAgentResponse,
} from '@modelboard/shared';
import type { BoardGateway } from '../ports/boardGateway.ts';
import type { HttpClient } from './httpClient.ts';

/** The server answers a fork once the agent host has copied its conversation (up to 60 s). */
const FORK_TIMEOUT_MS = 65_000;
/** The server answers a rewind once the agent's worker has stopped and its session is copied. */
const REWIND_TIMEOUT_MS = 65_000;

/** Ids the client makes are learned before the request leaves, so a retry after a reload finds them. */
export const createHttpBoardGateway = (http: HttpClient): BoardGateway => ({
  async getSnapshot(projectId) {
    return http.get(apiPaths.projectBoard(projectId), BoardSnapshotResponse);
  },
  async createItem(boardId, input) {
    return (await http.post(apiPaths.boardItems(boardId), input, BoardItemResponse)).item;
  },
  createAgent(projectId, input) {
    return http.post(apiPaths.projectAgents(projectId), input, CreateAgentResponse);
  },
  pickUpAgent(fromAgentId, input) {
    return http.post(apiPaths.agentPickup(fromAgentId), input, PickUpAgentResponse);
  },
  forkAgent(fromAgentId, input) {
    return http
      .withTimeout(FORK_TIMEOUT_MS)
      .post(apiPaths.agentFork(fromAgentId), input, ForkAgentResponse);
  },
  rewindAgent(agentId, input) {
    return http
      .withTimeout(REWIND_TIMEOUT_MS)
      .post(apiPaths.agentRewind(agentId), input, RewindAgentResponse);
  },
  async updateItem(itemId, patch) {
    return (await http.patch(apiPaths.item(itemId), patch, BoardItemResponse)).item;
  },
  deleteItem: (itemId) => http.delete(apiPaths.item(itemId)),
});
