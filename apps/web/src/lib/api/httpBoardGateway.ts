import {
  apiPaths,
  BoardItemResponse,
  BoardSnapshotResponse,
  CreateAgentResponse,
  ListClosedChatsResponse,
  PickUpAgentResponse,
} from '@modelboard/shared';
import type { BoardGateway } from '../ports/boardGateway.ts';
import type { MachineRoutes } from '../ports/machines.ts';
import type { HttpClient } from './httpClient.ts';

/** Ids the client makes are learned before the request leaves, so a retry after a reload finds them. */
export const createHttpBoardGateway = (http: HttpClient, routes?: MachineRoutes): BoardGateway => ({
  async getSnapshot(workspaceId) {
    const snapshot = await http.get(apiPaths.workspaceBoard(workspaceId), BoardSnapshotResponse);
    routes?.follow(workspaceId, [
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
  createAgent(workspaceId, input) {
    routes?.follow(workspaceId, [input.agentId, input.itemId]);
    return http.post(apiPaths.workspaceAgents(workspaceId), input, CreateAgentResponse);
  },
  async openAgentWindow(agentId, input) {
    routes?.follow(agentId, [input.itemId]);
    return (await http.post(apiPaths.agentWindow(agentId), input, BoardItemResponse)).item;
  },
  pickUpAgent(fromAgentId, input) {
    routes?.follow(fromAgentId, [input.agentId, input.itemId]);
    return http.post(apiPaths.agentPickup(fromAgentId), input, PickUpAgentResponse);
  },
  async listClosedChats(workspaceId, query) {
    const path = apiPaths.workspaceClosedChats(workspaceId, query);
    const { chats } = await http.get(path, ListClosedChatsResponse);
    routes?.follow(
      workspaceId,
      chats.map((c) => c.agent.id),
    );
    return chats;
  },
  async updateItem(itemId, patch) {
    return (await http.patch(apiPaths.item(itemId), patch, BoardItemResponse)).item;
  },
  deleteItem: (itemId) => http.delete(apiPaths.item(itemId)),
});
