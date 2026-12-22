import { randomUUID } from 'node:crypto';
import type { UUID } from 'node:crypto';
import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk';
import type { SummarizeLimits } from '@modelboard/core';
import type {
  CanUseTool,
  HookCallback,
  ModelInfo,
  Options,
  PermissionResult,
  Query,
  SDKUserMessage,
  SlashCommand as SdkSlashCommand,
} from '@anthropic-ai/claude-agent-sdk';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { ProxiedMcpServer } from '../tools/mcp.ts';
import { EFFORTS, HOST_MCP_SERVER } from '@modelboard/shared';
import type {
  Effort,
  EntryId,
  InternalSummarizeInput,
  InternalSummarizeResponse,
  ModelOption,
  SlashCommand,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import type {
  AgentRuntime,
  HostTool,
  RuntimeOutput,
  RuntimeSession,
  SessionHooks,
  SessionSpec,
  UserPrompt,
} from './agent-runtime.ts';
import { promptContent, STOP_FEEDBACK_PREFIX } from './agent-runtime.ts';
import { AsyncQueue } from './async-queue.ts';
import { SdkNormalizer } from './normalize.ts';

const LISTING_TIMEOUT_MS = 60_000;
/** A summary is a few sentences; this caps what one run can cost. */
const SUMMARY_LIMITS: SummarizeLimits = { maxOutputTokens: 600, timeoutMs: 90_000 };
/** Rows show one line of a description; some run to over a thousand characters. */
const DESCRIPTION_MAX = 300;

export interface ClaudeAgentSdkRuntimeOptions {
  /** The system `claude` executable. */
  claudeBin: string;
  /** Folder the short-lived model-listing session runs in. */
  homeDir: string;
  logger: Logger;
}

const isEffort = (v: string): v is Effort => (EFFORTS as readonly string[]).includes(v);

export const toModelOption = (info: ModelInfo): ModelOption => {
  const efforts = (info.supportsEffort === false ? [] : (info.supportedEffortLevels ?? [])).filter(
    isEffort,
  );
  const list: Effort[] = efforts.length > 0 ? efforts : ['medium'];
  const defaultEffort = list.includes('medium') ? 'medium' : (list[0] ?? 'medium');
  return {
    id: info.value,
    displayName: info.displayName || info.value,
    efforts: list,
    defaultEffort,
  };
};

/** One row per name: a user's and a project's skill may share one. */
export const toSlashCommands = (commands: readonly SdkSlashCommand[]): SlashCommand[] => {
  const byName = new Map<string, SlashCommand>();
  for (const c of commands) {
    if (c.name === '' || byName.has(c.name)) continue;
    byName.set(c.name, {
      name: c.name,
      description: c.description.replace(/\s+/g, ' ').trim().slice(0, DESCRIPTION_MAX),
      argumentHint: c.argumentHint,
      aliases: c.aliases ?? [],
    });
  }
  return [...byName.values()];
};

/** A method the SDK's Query has at runtime but leaves out of its type declarations. */
type TitlingQuery = Query & {
  generateSessionTitle?: (
    description: string,
    options?: { persist?: boolean },
  ) => Promise<string | null | undefined>;
};

/** What the services and the host set to configure Modelboard itself. */
const SERVICE_ENV = [
  'AGENT_HOST_SOCKET',
  'AGENT_HOST_SOCKET',
  'AGENT_IDLE_TIMEOUT',
  'AGENT_SOCKETS_DIR',
  'CLAUDE_ACCOUNT_CMD',
  'CLAUDE_BIN',
  'DATABASE_PATH',
  'DATABASE_POOL_SIZE',
  'DATABASE_URL',
  'GH_BIN',
  'HOST',
  'LOG_LEVEL',
  'MAX_RUNNING_AGENTS',
  'MIN_FREE_MEMORY',
  'NODE_ENV',
  'PORT',
  'STATIC_DIR',
  'WORKER_MEMORY_MAX',
  'WORKER_MODE',
  'WORKER_RELEASE_DIR',
  'WORKER_SHELL',
];

/** The host's environment for a session; `configDir` selects the Claude account. */
export const sessionEnv = (configDir: string | null): Record<string, string | undefined> => {
  // Commands an agent runs must not act on the Modelboard that runs it, e.g. open its database.
  const env: Record<string, string | undefined> = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !SERVICE_ENV.includes(name)),
  );
  // Started from inside a Claude Code session (dev), the child would think it is nested.
  delete env['CLAUDECODE'];
  // Pass the CLI's session_state_changed messages on to us; by default only the SDK reads them.
  env['CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS'] = '1';
  // Lets the user's own hooks tell they run under Modelboard.
  env['MODELBOARD'] = '1';
  if (configDir !== null) env['CLAUDE_CONFIG_DIR'] = configDir;
  return env;
};

/** The permission-rule prefix of every tool the host's own MCP server offers. */
const HOST_TOOL_PREFIX = `mcp__${HOST_MCP_SERVER}__`;

/** The board's own tools never ask: the owner already trusts the host that offers them. */
export const isHostTool = (toolName: string): boolean => toolName.startsWith(HOST_TOOL_PREFIX);

/**
 * The Stop hook's callback. When it blocks, it also emits a notice entry carrying the reason
 * (Claude Code's own copy of the feedback is a meta line the transcript reader hides).
 */
export const makeStopHook =
  (
    onStop: NonNullable<SessionSpec['onStop']>,
    emit: (output: RuntimeOutput) => void,
    newId: () => string,
  ): HookCallback =>
  async (hookInput) => {
    if (hookInput.hook_event_name !== 'Stop') return {};
    const background = hookInput.background_tasks ?? [];
    const crons = (hookInput.session_crons?.length ?? 0) > 0;
    const verdict = await onStop({
      lastAssistantMessage: hookInput.last_assistant_message ?? null,
      wakingWork: background.some((task) => task.type !== 'shell') || crons,
      backgroundWork: background.length > 0 || crons,
      stopHookActive: hookInput.stop_hook_active,
    });
    if (!verdict.block) return {};
    emit({
      type: 'entry',
      entry: {
        id: newId() as EntryId,
        kind: 'notice',
        text: `${STOP_FEEDBACK_PREFIX}\n${verdict.reason}`,
      },
    });
    return { decision: 'block', reason: verdict.reason };
  };

/** The PostToolBatch hook's callback. A subagent's tool calls are not the session's own. */
export const makeToolBatchHook =
  (afterTools: SessionSpec['afterTools']): HookCallback =>
  async (hookInput) => {
    if (hookInput.hook_event_name !== 'PostToolBatch' || hookInput.agent_id !== undefined) {
      return {};
    }
    const text = await afterTools(hookInput.tool_calls.map((call) => call.tool_name));
    if (text === null) return {};
    return { hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext: text } };
  };

/** The SDK definitions of the host tools. */
export const sdkToolsFor = (tools: readonly HostTool[]) =>
  tools.map((t) =>
    tool(
      t.name,
      t.description,
      t.inputShape,
      async (args) => {
        const outcome = await t.handler(args);
        return {
          content: [{ type: 'text', text: outcome.text }],
          ...(outcome.isError === true && { isError: true }),
        };
      },
      { alwaysLoad: t.alwaysLoad === true },
    ),
  );

const mcpServerFor = (tools: readonly HostTool[]) =>
  createSdkMcpServer({ name: HOST_MCP_SERVER, tools: sdkToolsFor(tools) });

/**
 * An SDK MCP server that offers an upstream server's tools. The upstream JSON Schemas are carried
 * through unchanged: the server answers `tools/list` and `tools/call` itself instead of
 * registering Zod tools, so no schema is converted.
 */
export const proxiedMcpServer = (server: ProxiedMcpServer) => {
  const mcp = new McpServer(
    { name: server.name, version: '1' },
    {
      capabilities: { tools: {} },
      ...(server.instructions !== undefined && { instructions: server.instructions }),
    },
  );
  mcp.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: server.tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: { type: 'object' as const, ...t.inputSchema },
      ...(t.annotations !== undefined && { annotations: t.annotations }),
    })),
  }));
  mcp.server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const outcome = await server.call(request.params.name, request.params.arguments ?? {});
    return {
      content: [{ type: 'text' as const, text: outcome.text }],
      ...(outcome.isError === true && { isError: true }),
    };
  });
  return { type: 'sdk' as const, name: server.name, instance: mcp };
};

/** The SDK user message for a prompt; images go as base64 content blocks. */
export const userMessage = (prompt: UserPrompt): SDKUserMessage => {
  const content = promptContent(prompt);
  return {
    type: 'user',
    message: {
      role: 'user',
      content:
        typeof content === 'string'
          ? content
          : content.map((block) =>
              block.type === 'text'
                ? { type: 'text', text: block.text }
                : {
                    type: 'image',
                    source: { type: 'base64', media_type: block.mediaType, data: block.data },
                  },
            ),
    },
    parent_tool_use_id: null,
    uuid: prompt.uuid as UUID,
    ...(prompt.midTurn === true && { priority: 'next' as const }),
  };
};

/** Runs agents with the Claude Agent SDK; the only part of the host that knows the SDK. */
export class ClaudeAgentSdkRuntime implements AgentRuntime {
  readonly #options: ClaudeAgentSdkRuntimeOptions;

  constructor(options: ClaudeAgentSdkRuntimeOptions) {
    this.#options = options;
  }

  openSession(spec: SessionSpec, hooks: SessionHooks): RuntimeSession {
    const log = this.#options.logger;
    const input = new AsyncQueue<SDKUserMessage>();
    const abortController = new AbortController();
    const canUseTool: CanUseTool = async (toolName, toolInput, opts): Promise<PermissionResult> =>
      isHostTool(toolName)
        ? { behavior: 'allow', updatedInput: toolInput }
        : spec.canUseTool({
            toolName,
            input: toolInput,
            title: opts.title ?? null,
            reason: opts.decisionReason ?? null,
            askRule: opts.matchedAskRule !== undefined,
            toolUseId: opts.toolUseID,
            subagentId: opts.agentID ?? null,
            signal: opts.signal,
          });
    const { onStop, localSettings } = spec;
    const stop = onStop === null ? null : makeStopHook(onStop, hooks.onOutput, randomUUID);
    const instructions = localSettings?.instructions ?? null;
    const append =
      instructions === null
        ? spec.systemPromptAppend
        : `${spec.systemPromptAppend}\n\n${instructions}`;
    const options: Options = {
      cwd: spec.cwd,
      model: spec.model,
      effort: spec.effort,
      permissionMode: 'auto',
      canUseTool,
      allowedTools: [`${HOST_TOOL_PREFIX}*`],
      askWhenAutoModeCannotCheck: true,
      systemPrompt: { type: 'preset', preset: 'claude_code', append },
      hooks: {
        PostToolBatch: [{ hooks: [makeToolBatchHook(spec.afterTools)] }],
        ...(stop !== null && { Stop: [{ hooks: [stop] }] }),
      },
      ...(localSettings !== null && {
        settingSources: ['user', 'project'],
        ...(localSettings.settings !== null && { settings: localSettings.settings }),
      }),
      // The model-written one-line status of each sub-agent, for the background-task chip.
      agentProgressSummaries: true,
      includePartialMessages: true,
      env: sessionEnv(spec.configDir),
      pathToClaudeCodeExecutable: this.#options.claudeBin,
      abortController,
      stderr: (data) => {
        log.debug({ stderr: data.trimEnd() }, 'claude stderr');
      },
      ...(spec.resume !== null && { resume: spec.resume }),
      ...(spec.tools.length + (spec.mcpServers?.length ?? 0) > 0 && {
        mcpServers: {
          ...(spec.tools.length > 0 && { [HOST_MCP_SERVER]: mcpServerFor(spec.tools) }),
          ...Object.fromEntries(
            (spec.mcpServers ?? [])
              .filter((s) => s.name !== HOST_MCP_SERVER)
              .map((s) => [s.name, proxiedMcpServer(s)]),
          ),
        },
      }),
    };
    const q: Query = query({ prompt: input, options });
    const normalizer = new SdkNormalizer(randomUUID, spec.usageBaseline);
    const state = { closed: false };

    void (async () => {
      try {
        for await (const msg of q) {
          for (const output of normalizer.push(msg)) hooks.onOutput(output);
        }
        hooks.onEnd(state.closed ? null : new Error('The Claude session ended unexpectedly'));
      } catch (err) {
        hooks.onEnd(state.closed ? null : err instanceof Error ? err : new Error(String(err)));
      }
    })();

    return {
      send: (prompt) => {
        input.push(userMessage(prompt));
      },
      interrupt: async () => {
        await q.interrupt();
      },
      setModel: (model) => q.setModel(model),
      contextUsage: async () => {
        const usage = await q.getContextUsage({ detail: 'summary' });
        return {
          usedTokens: Math.round(usage.totalTokens),
          maxTokens: Math.round(usage.maxTokens),
        };
      },
      generateTitle: async (description) => {
        const titling = q as TitlingQuery;
        if (!titling.generateSessionTitle) {
          log.warn('the Agent SDK cannot generate session titles');
          return null;
        }
        try {
          return (await titling.generateSessionTitle(description, { persist: true })) ?? null;
        } catch (err) {
          log.warn({ err }, 'generating a session title failed');
          return null;
        }
      },
      close: () => {
        if (state.closed) return;
        state.closed = true;
        input.end();
        q.close();
      },
    };
  }

  async listModels(): Promise<ModelOption[]> {
    const models = await this.#ask(this.#options.homeDir, null, 'models', (q) =>
      q.supportedModels(),
    );
    return models.map(toModelOption);
  }

  async listCommands(cwd: string, configDir: string | null): Promise<SlashCommand[]> {
    return toSlashCommands(
      await this.#ask(cwd, configDir, 'commands', (q) => q.supportedCommands()),
    );
  }

  async summarize(
    input: InternalSummarizeInput,
    limits: SummarizeLimits = SUMMARY_LIMITS,
  ): Promise<InternalSummarizeResponse> {
    const abortController = new AbortController();
    const timer = setTimeout(() => {
      abortController.abort();
    }, limits.timeoutMs);
    const q = query({
      prompt: input.prompt,
      options: {
        cwd: this.#options.homeDir,
        env: {
          ...sessionEnv(null),
          CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(limits.maxOutputTokens),
        },
        pathToClaudeCodeExecutable: this.#options.claudeBin,
        model: input.model,
        systemPrompt: input.system,
        // No tools, MCP servers, settings (hooks, CLAUDE.md, plugins) or saved session: one
        // answer from the prompt alone, which nothing on the board shows as an agent.
        tools: [],
        mcpServers: {},
        strictMcpConfig: true,
        settingSources: [],
        permissionMode: 'dontAsk',
        persistSession: false,
        maxTurns: 1,
        thinking: { type: 'disabled' },
        abortController,
      },
    });
    let model = input.model;
    try {
      for await (const message of q) {
        if (message.type === 'system' && message.subtype === 'init') model = message.model;
        if (message.type !== 'result') continue;
        if (message.subtype !== 'success' || message.is_error) {
          throw new Error('The model could not write a summary');
        }
        return { text: message.result, model };
      }
      throw new Error('The model ended without an answer');
    } catch (err) {
      if (abortController.signal.aborted)
        throw new Error('The summary took too long', { cause: err });
      throw err;
    } finally {
      clearTimeout(timer);
      q.close();
    }
  }

  /**
   * Asks Claude Code about itself. The session gets no prompt, so no model is called: the
   * answer comes from the CLI's initialize answer.
   */
  async #ask<T>(
    cwd: string,
    configDir: string | null,
    what: string,
    question: (q: Query) => Promise<T>,
  ): Promise<T> {
    const input = new AsyncQueue<SDKUserMessage>();
    const q = query({
      prompt: input,
      options: {
        cwd,
        env: sessionEnv(configDir),
        pathToClaudeCodeExecutable: this.#options.claudeBin,
      },
    });
    // No prompt is sent, so only system messages arrive; reading them keeps the stream moving.
    const messages = q[Symbol.asyncIterator]();
    const drain = (async () => {
      while (!(await messages.next()).done);
    })().catch(() => undefined);
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        question(q),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`Timed out asking Claude Code for its ${what}`));
          }, LISTING_TIMEOUT_MS);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      input.end();
      q.close();
      await drain;
    }
  }
}
