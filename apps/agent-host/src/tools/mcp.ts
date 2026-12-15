import { HOST_MCP_SERVER, MCP_CALL_TOOL, MCP_TOOLS_TOOL, McpToolsReply } from '@modelboard/shared';
import type { McpProxiedServer } from '@modelboard/shared';
import type { ToolOutcome } from '../runtime/agent-runtime.ts';

/** An upstream MCP server the host proxies, with the call that goes through the host. */
export interface ProxiedMcpServer extends McpProxiedServer {
  call: (tool: string, args: Record<string, unknown>) => Promise<ToolOutcome>;
}

/** How long the host may take to connect to the agent's servers when a session starts. */
const LIST_TIMEOUT_MS = 45_000;
/** Longer than the host's own limit on an upstream call, so the host's error arrives first. */
const CALL_TIMEOUT_MS = 125_000;

/**
 * The servers the host offers this agent. A host that does not know the proxy (an earlier
 * release), a refusal or an unreadable answer all mean no servers: the session starts without.
 */
export const forwardedMcpServers = async (
  run: (name: string, args: unknown, hops: number, timeoutMs: number) => Promise<ToolOutcome>,
  hops: () => number,
): Promise<ProxiedMcpServer[]> => {
  const reply = await run(MCP_TOOLS_TOOL, {}, 0, LIST_TIMEOUT_MS);
  if (reply.isError === true) return [];
  let json: unknown;
  try {
    json = JSON.parse(reply.text);
  } catch {
    return [];
  }
  const parsed = McpToolsReply.safeParse(json);
  if (!parsed.success) return [];
  return parsed.data.servers
    .filter((s) => s.name !== HOST_MCP_SERVER && s.tools.length > 0)
    .map((server) => ({
      ...server,
      call: (tool, args) =>
        run(MCP_CALL_TOOL, { server: server.name, tool, arguments: args }, hops(), CALL_TIMEOUT_MS),
    }));
};
