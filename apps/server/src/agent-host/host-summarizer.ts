import type { Summarizer } from '@modelboard/core';
import type { Logger } from 'pino';
import type { AgentHostClient } from './client.ts';
import { HostUnavailableError } from './client.ts';

/** Summaries run on the agent host, which runs Claude Code; the api only asks. */
export class HostSummarizer implements Summarizer {
  constructor(
    private readonly host: AgentHostClient,
    private readonly logger: Logger,
  ) {}

  async summarize(input: { model: string; system: string; prompt: string }) {
    try {
      const { text, model } = await this.host.summarize(input);
      return { ok: true as const, text, model };
    } catch (err) {
      if (err instanceof HostUnavailableError) return { ok: false as const, message: err.message };
      this.logger.warn({ err }, 'summary failed');
      return {
        ok: false as const,
        message: err instanceof Error ? err.message : 'The summary could not be written',
      };
    }
  }
}
