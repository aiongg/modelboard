import type { Summarizer } from '@modelboard/core';
import type { Logger } from 'pino';
import type { AgentRuntime } from './agent-runtime.ts';

/** The host's own model calls (catch-up refreshes), run by the runtime in this process. */
export const runtimeSummarizer = (
  runtime: Pick<AgentRuntime, 'summarize'>,
  logger: Pick<Logger, 'warn'>,
): Summarizer => ({
  summarize: async ({ limits, ...input }) => {
    try {
      const { text, model } = await runtime.summarize(input, limits);
      return { ok: true, text, model };
    } catch (err) {
      logger.warn({ err }, 'a model call failed');
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'The model call failed',
      };
    }
  },
});
