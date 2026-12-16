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
  /** Asks the host to connect to the server again and record the result. */
  checkServer(id: string): Promise<void>;
  /** Starts the OAuth sign-in; resolves to the page the browser goes to. */
  connectOAuth(id: string, returnTo: string): Promise<string>;
  /** Deletes the server's OAuth tokens. */
  disconnectOAuth(id: string): Promise<void>;
  listKeys(): Promise<readonly SecretMeta[]>;
  setKey(id: string, input: SetSecretInput): Promise<void>;
  removeKey(id: string): Promise<void>;
}
