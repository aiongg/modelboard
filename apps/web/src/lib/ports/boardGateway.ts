import type {
  AgentId,
  BoardId,
  BoardItem,
  BoardSnapshotResponse,
  CreateAgentInput,
  CreateAgentResponse,
  CreateBoardItemInput,
  ForkAgentInput,
  ForkAgentResponse,
  ItemId,
  PickUpAgentInput,
  PickUpAgentResponse,
  RewindAgentInput,
  RewindAgentResponse,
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
  /**
   * Opens a new chat as a fork of `fromAgentId` made before one of the owner's messages;
   * resolves once its transcript is in place. Safe to repeat with the same ids.
   */
  forkAgent(fromAgentId: AgentId, input: ForkAgentInput): Promise<ForkAgentResponse>;
  /**
   * Drops the owner's message `input.entryId` and everything after it from the chat's
   * conversation; resolves once the conversation is cut. Safe to repeat with the same ids.
   */
  rewindAgent(agentId: AgentId, input: RewindAgentInput): Promise<RewindAgentResponse>;
  updateItem(itemId: ItemId, patch: UpdateBoardItemPatch): Promise<BoardItem>;
  deleteItem(itemId: ItemId): Promise<void>;
}
