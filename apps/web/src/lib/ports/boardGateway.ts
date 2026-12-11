import type {
  AgentId,
  BoardId,
  BoardItem,
  BoardSnapshotResponse,
  ClosedChat,
  CreateAgentInput,
  CreateAgentResponse,
  CreateBoardItemInput,
  ItemId,
  OpenAgentWindowInput,
  PickUpAgentInput,
  PickUpAgentResponse,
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
  /** Puts a closed chat's window back; rejects with a conflict when the agent has another one. */
  openAgentWindow(agentId: AgentId, input: OpenAgentWindowInput): Promise<BoardItem>;
  /**
   * Opens a new chat beside `fromAgentId`'s and sends it the message with a digest of the old
   * chat. Safe to repeat with the same ids.
   */
  pickUpAgent(fromAgentId: AgentId, input: PickUpAgentInput): Promise<PickUpAgentResponse>;
  /** The workspace's chats without a window, newest activity first, matching `query`. */
  listClosedChats(workspaceId: WorkspaceId, query: string): Promise<ClosedChat[]>;
  updateItem(itemId: ItemId, patch: UpdateBoardItemPatch): Promise<BoardItem>;
  deleteItem(itemId: ItemId): Promise<void>;
}
