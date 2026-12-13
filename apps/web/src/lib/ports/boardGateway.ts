import type {
  AgentId,
  BoardId,
  BoardItem,
  BoardSnapshotResponse,
  CreateAgentInput,
  CreateAgentResponse,
  CreateBoardItemInput,
  ItemId,
  PickUpAgentInput,
  PickUpAgentResponse,
  UpdateBoardItemPatch,
  ProjectId,
} from '@modelboard/shared';

/**
 * A project's board: its items and agents. Every call may take hundreds of milliseconds and
 * may fail; implementations reject with a `GatewayError` so callers can tell whether to retry.
 */
export interface BoardGateway {
  getSnapshot(projectId: ProjectId): Promise<BoardSnapshotResponse>;
  createItem(boardId: BoardId, input: CreateBoardItemInput): Promise<BoardItem>;
  createAgent(projectId: ProjectId, input: CreateAgentInput): Promise<CreateAgentResponse>;
  /**
   * Opens a new chat that picks up from `fromAgentId`, waiting until the user continues. Safe
   * to repeat with the same ids.
   */
  pickUpAgent(fromAgentId: AgentId, input: PickUpAgentInput): Promise<PickUpAgentResponse>;
  updateItem(itemId: ItemId, patch: UpdateBoardItemPatch): Promise<BoardItem>;
  deleteItem(itemId: ItemId): Promise<void>;
}
