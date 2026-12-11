import {
  apiPaths,
  BoardItemResponse,
  BoardSnapshotResponse,
  CreateAgentResponse,
  ListClosedChatsResponse,
  PickUpAgentResponse,
} from '@modelboard/shared';
import type { BoardGateway } from '../ports/boardGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpBoardGateway = (http: HttpClient): BoardGateway => ({
  getSnapshot: (workspaceId) =>
    http.get(apiPaths.workspaceBoard(workspaceId), BoardSnapshotResponse),
  async createItem(boardId, input) {
    return (await http.post(apiPaths.boardItems(boardId), input, BoardItemResponse)).item;
  },
  createAgent: (workspaceId, input) =>
    http.post(apiPaths.workspaceAgents(workspaceId), input, CreateAgentResponse),
  async openAgentWindow(agentId, input) {
    return (await http.post(apiPaths.agentWindow(agentId), input, BoardItemResponse)).item;
  },
  pickUpAgent: (fromAgentId, input) =>
    http.post(apiPaths.agentPickup(fromAgentId), input, PickUpAgentResponse),
  async listClosedChats(workspaceId, query) {
    const path = apiPaths.workspaceClosedChats(workspaceId, query);
    return (await http.get(path, ListClosedChatsResponse)).chats;
  },
  async updateItem(itemId, patch) {
    return (await http.patch(apiPaths.item(itemId), patch, BoardItemResponse)).item;
  },
  deleteItem: (itemId) => http.delete(apiPaths.item(itemId)),
});
