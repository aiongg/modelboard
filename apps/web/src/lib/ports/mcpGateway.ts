import type {
  McpServerListResponse,
  SecretMeta,
  SetMcpServerInput,
  SetSecretInput,
} from '@modelboard/shared';

/** MCP servers and the metadata of their keys. A key's value is only ever sent, never read. */
export interface McpGateway {
  listServers(): Promise<McpServerListResponse>;
  setServer(id: string, input: SetMcpServerInput): Promise<void>;
  removeServer(id: string): Promise<void>;
  listKeys(): Promise<readonly SecretMeta[]>;
  setKey(id: string, input: SetSecretInput): Promise<void>;
  removeKey(id: string): Promise<void>;
}
