import type { SlashCommand, ProjectId } from '@modelboard/shared';

/** Slash commands and skills of a project folder's chats. Rejects with `GatewayError`. */
export interface CommandGateway {
  listCommands(projectId: ProjectId, account: string | null): Promise<SlashCommand[]>;
}
