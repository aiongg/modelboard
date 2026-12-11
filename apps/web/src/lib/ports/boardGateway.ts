import type {
  BoardId,
  BoardItem,
  BoardSnapshotResponse,
  CreateAgentInput,
  CreateAgentResponse,
  CreateBoardItemInput,
  ItemId,
  UpdateBoardItemPatch,
  WorkspaceId,
} from '@modelboard/shared';

/**
 * A workspace's board: its windows and agents. Every call may take hundreds of milliseconds and
 * may fail; implementations reject with a `GatewayError` so callers can tell whether to retry.
 */
export interface BoardGateway {
  getSnapshot(workspaceId: WorkspaceId): Promise<BoardSnapshotResponse>;
  createItem(boardId: BoardId, input: CreateBoardItemInput): Promise<BoardItem>;
  createAgent(workspaceId: WorkspaceId, input: CreateAgentInput): Promise<CreateAgentResponse>;
  updateItem(itemId: ItemId, patch: UpdateBoardItemPatch): Promise<BoardItem>;
  deleteItem(itemId: ItemId): Promise<void>;
}
