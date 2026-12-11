import { randomUUID } from 'node:crypto';
import type { UUID } from 'node:crypto';
import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk';
import type {
  CanUseTool,
  ModelInfo,
  Options,
  PermissionResult,
  Query,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { EFFORTS } from '@modelboard/shared';
import type { Effort, ModelOption } from '@modelboard/shared';
import type { Logger } from 'pino';
import type {
  AgentRuntime,
  HostTool,
  RuntimeSession,
  SessionHooks,
  SessionSpec,
  UserPrompt,
} from './agent-runtime.ts';
import { AsyncQueue } from './async-queue.ts';
import { SdkNormalizer } from './normalize.ts';

const MODELS_TIMEOUT_MS = 60_000;
const MCP_SERVER_NAME = 'modelboard';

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

/** A method the SDK's Query has at runtime but leaves out of its type declarations. */
type TitlingQuery = Query & {
  generateSessionTitle?: (
    description: string,
    options?: { persist?: boolean },
  ) => Promise<string | null | undefined>;
};

/** The host's environment for a session; `configDir` selects the Claude account. */
const sessionEnv = (configDir: string | null): Record<string, string | undefined> => {
  const env: Record<string, string | undefined> = { ...process.env };
  // Started from inside a Claude Code session (dev), the child would think it is nested.
  delete env['CLAUDECODE'];
  if (configDir !== null) env['CLAUDE_CONFIG_DIR'] = configDir;
  return env;
};

const mcpServerFor = (tools: readonly HostTool[]) =>
  createSdkMcpServer({
    name: MCP_SERVER_NAME,
    tools: tools.map((t) =>
      tool(t.name, t.description, t.inputShape, async (args) => {
        const outcome = await t.handler(args);
        return {
          content: [{ type: 'text', text: outcome.text }],
          ...(outcome.isError === true && { isError: true }),
        };
      }),
    ),
  });

export const userMessage = (prompt: UserPrompt): SDKUserMessage => ({
  type: 'user',
  message: {
    role: 'user',
    content:
      prompt.texts.length === 1
        ? (prompt.texts[0] ?? '')
        : prompt.texts.map((text) => ({ type: 'text' as const, text })),
  },
  parent_tool_use_id: null,
  uuid: prompt.uuid as UUID,
});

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
      spec.canUseTool({
        toolName,
        input: toolInput,
        title: opts.title ?? null,
        reason: opts.decisionReason ?? null,
        toolUseId: opts.toolUseID,
        subagentId: opts.agentID ?? null,
        signal: opts.signal,
      });
    const options: Options = {
      cwd: spec.cwd,
      model: spec.model,
      effort: spec.effort,
      permissionMode: 'auto',
      canUseTool,
      askWhenAutoModeCannotCheck: true,
      systemPrompt: { type: 'preset', preset: 'claude_code', append: spec.systemPromptAppend },
      includePartialMessages: true,
      env: sessionEnv(spec.configDir),
      pathToClaudeCodeExecutable: this.#options.claudeBin,
      abortController,
      stderr: (data) => {
        log.debug({ stderr: data.trimEnd() }, 'claude stderr');
      },
      ...(spec.resume !== null && { resume: spec.resume }),
      ...(spec.tools.length > 0 && { mcpServers: { [MCP_SERVER_NAME]: mcpServerFor(spec.tools) } }),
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

  /**
   * Asks Claude Code for its models. The session gets no prompt, so no model is called: the
   * list comes from the CLI's initialize answer.
   */
  async listModels(): Promise<ModelOption[]> {
    const input = new AsyncQueue<SDKUserMessage>();
    const q = query({
      prompt: input,
      options: {
        cwd: this.#options.homeDir,
        env: sessionEnv(null),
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
      const models = await Promise.race([
        q.supportedModels(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error('Timed out asking Claude Code for its models'));
          }, MODELS_TIMEOUT_MS);
        }),
      ]);
      return models.map(toModelOption);
    } finally {
      clearTimeout(timer);
      input.end();
      q.close();
      await drain;
    }
  }
}
