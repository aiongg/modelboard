import type { HostEvent, ModelOption, SlashCommand } from '@modelboard/shared';
import type { AgentHostClient } from './client.ts';
import { HostUnavailableError } from './client.ts';

const unavailable = (): Promise<never> => Promise.reject(new HostUnavailableError());

/** Stands in for the agent host until it exists: every command fails, no event ever arrives. */
export class UnavailableAgentHostClient implements AgentHostClient {
  constructor(private readonly fallbackModels: readonly ModelOption[]) {}

  sendMessage = unavailable;
  interrupt = unavailable;
  decidePermission = unavailable;
  reloadConfig = unavailable;
  stop = unavailable;
  taskEvent = unavailable;
  liveAgents = unavailable;
  forkTranscript = unavailable;
  rewind = unavailable;
  listEntries = unavailable;
  stepEntries = unavailable;
  transcriptRetention = unavailable;
  listFirst = unavailable;
  listRecent = unavailable;
  findEntry = unavailable;
  summarize = unavailable;
  catchupRefresh = unavailable;

  listModels(): Promise<ModelOption[]> {
    return Promise.resolve([...this.fallbackModels]);
  }

  listCommands(): Promise<SlashCommand[]> {
    return Promise.resolve([]);
  }

  health(): Promise<boolean> {
    return Promise.resolve(false);
  }

  defaultMaxRunningAgents(): Promise<number | null> {
    return Promise.resolve(null);
  }

  subscribe(_listener: (event: HostEvent) => void): () => void {
    return () => undefined;
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}
