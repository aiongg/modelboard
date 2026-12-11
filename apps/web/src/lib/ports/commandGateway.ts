import type { SlashCommand, WorkspaceId } from '@modelboard/shared';

/** Slash commands and skills of a workspace folder's chats. Rejects with `GatewayError`. */
export interface CommandGateway {
  listCommands(workspaceId: WorkspaceId, account: string | null): Promise<SlashCommand[]>;
}
