import { NotFoundError } from '@modelboard/core';
import { FALLBACK_MODELS } from '@modelboard/shared';
import { pino } from 'pino';
import type { EntryId } from '@modelboard/shared';
import type {
  AgentRuntime,
  RuntimeOutput,
  RuntimeSession,
  SessionHooks,
  SessionSpec,
  TurnResultContent,
  UserPrompt,
} from '../src/runtime/agent-runtime.ts';
import { promptText } from '../src/sessions/attachments.ts';
import type { PeerDirectory } from '../src/tools/peer.ts';
import { PeerRateLimit } from '../src/tools/peer-rate-limit.ts';

/** Fake Agent SDK sessions: tests drive their output by hand. */
export class FakeSession implements RuntimeSession {
  readonly prompts: UserPrompt[] = [];
  closed = false;
  interrupted = 0;
  models: string[] = [];
  /** Title requests; the test answers each with `resolve`. */
  readonly titleRequests: { text: string; resolve: (title: string | null) => void }[] = [];

  constructor(
    readonly spec: SessionSpec,
    readonly hooks: SessionHooks,
  ) {}

  send(prompt: UserPrompt): void {
    this.prompts.push(prompt);
  }
  /** Each prompt's text, its messages joined. */
  get sent(): string[] {
    return this.prompts.map((p) => p.messages.map(promptText).join('\n\n'));
  }
  emit(...outputs: RuntimeOutput[]): void {
    for (const o of outputs) this.hooks.onOutput(o);
  }
  endTurn(isError = false): void {
    this.emit({ type: 'turn_end', entry: turnResult(isError) });
  }
  interrupt(): Promise<void> {
    this.interrupted++;
    this.endTurn(true);
    return Promise.resolve();
  }
  setModel(model: string): Promise<void> {
    this.models.push(model);
    return Promise.resolve();
  }
  context = { usedTokens: 1234, maxTokens: 200_000 };
  contextUsage() {
    return Promise.resolve({ ...this.context });
  }
  generateTitle(text: string): Promise<string | null> {
    return new Promise((resolve) => {
      this.titleRequests.push({ text, resolve });
    });
  }
  close(): void {
    this.closed = true;
    this.hooks.onEnd(null);
  }
}

export class FakeRuntime implements AgentRuntime {
  readonly sessions: FakeSession[] = [];
  openSession(spec: SessionSpec, hooks: SessionHooks): RuntimeSession {
    const session = new FakeSession(spec, hooks);
    this.sessions.push(session);
    return session;
  }
  listModels() {
    return Promise.resolve([...FALLBACK_MODELS]);
  }
  listCommands() {
    return Promise.resolve([]);
  }
  summarize() {
    return Promise.reject(new Error('No model in tests'));
  }
}

let turnIds = 0;
export const turnResult = (isError: boolean): TurnResultContent => ({
  id: `turn-${String(++turnIds)}` as EntryId,
  kind: 'turn_result',
  durationMs: 10,
  isError,
  stopReason: null,
  error: isError ? 'stopped' : null,
  usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 },
  costUsd: 0.5,
});

/** Tool deps for tests that change no agent's model or effort: the fallback models. */
export const noRunConfig = () => ({
  models: () => Promise.resolve([...FALLBACK_MODELS]),
  changeRunConfig: () => Promise.resolve(false),
});

/** Peer tools that find no agents and no machines, for tests that do not use them. */
export const noPeers = (): PeerDirectory => ({
  agents: {
    listForPeers: () => Promise.resolve([]),
    readForPeer: (id) => Promise.reject(new NotFoundError('agent', id)),
    ownerQuoteFor: (id) => Promise.reject(new NotFoundError('agent', id)),
  },
  machines: () => Promise.resolve([]),
  limit: new PeerRateLimit(),
  logger: pino({ level: 'silent' }),
});
