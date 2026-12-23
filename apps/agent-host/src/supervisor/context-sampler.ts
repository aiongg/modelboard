import { open } from 'node:fs/promises';
import type { Repositories } from '@modelboard/core';
import type { Agent, AgentId } from '@modelboard/shared';
import type { Logger } from 'pino';
import { contextTokens } from '../runtime/normalize.ts';
import { findSessionFile } from '../sessions/transcripts.ts';

const SAMPLE_MS = 5_000;
/** First read from the end of the file; doubled while it holds no usage. */
const TAIL_BYTES = 128 * 1024;
/** One line can hold several images. */
const TAIL_MAX_BYTES = 32 * 1024 * 1024;
/** The window assumed until a model's first turn ends and its worker reports the real one. */
const DEFAULT_WINDOW = 1_000_000;

interface SessionLine {
  type?: string;
  subtype?: string;
  isSidechain?: boolean;
  message?: { usage?: Parameters<typeof contextTokens>[0] };
}

/**
 * The context size as of the last model request in the lines, latest first: 0 when the
 * conversation was compacted since (small, until the next request tells), undefined when the
 * lines do not tell.
 */
const usedTokensIn = (lines: readonly string[]): number | undefined => {
  for (const line of lines.toReversed()) {
    if (!line.includes('"usage"') && !line.includes('compact_boundary')) continue;
    let parsed: SessionLine;
    try {
      parsed = JSON.parse(line) as SessionLine;
    } catch {
      continue;
    }
    if (parsed.type === 'system' && parsed.subtype === 'compact_boundary') return 0;
    if (parsed.type !== 'assistant' || parsed.isSidechain === true) continue;
    const used = contextTokens(parsed.message?.usage);
    // A message Claude Code wrote itself, such as an error, reports no tokens.
    if (used > 0) return used;
  }
  return undefined;
};

/** The context size a session file ends with; null when it does not tell. */
export const sessionFileContext = async (path: string): Promise<number | null> => {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    for (let bytes = TAIL_BYTES; ; bytes *= 2) {
      const length = Math.min(bytes, size);
      const buffer = Buffer.alloc(length);
      await file.read(buffer, 0, length, size - length);
      const lines = buffer.toString('utf8').split('\n');
      // The first line is cut unless the whole file was read.
      const used = usedTokensIn(length < size ? lines.slice(1) : lines);
      if (used !== undefined) return used;
      if (length === size || bytes >= TAIL_MAX_BYTES) return null;
    }
  } finally {
    await file.close();
  }
};

export interface ContextSamplerDeps {
  repos: Repositories;
  /** Every Claude config directory a session file may be in. */
  configDirs: () => Promise<string[]>;
  /** Leave out the agents of paired machines: their own hosts sample them. */
  localOnly: boolean;
  logger: Logger;
  intervalMs?: number;
}

interface Sampled {
  sessionId: string;
  path: string;
  size: number;
  used: number | null;
  /** What this sampler last stored. */
  stored: number | null;
}

/**
 * Keeps `Agent.context` of this computer's agents current while they are in a turn, from their
 * session files: their workers, on whatever release, store it only as a turn ends. On a paired
 * machine the outbox takes each change to the hub.
 */
export class ContextSampler {
  readonly #d: ContextSamplerDeps;
  readonly #sampled = new Map<AgentId, Sampled>();
  #timer: NodeJS.Timeout | null = null;
  #running: Promise<void> | null = null;

  constructor(deps: ContextSamplerDeps) {
    this.#d = deps;
  }

  start(): void {
    this.#timer = setInterval(() => void this.sample(), this.#d.intervalMs ?? SAMPLE_MS);
    this.#timer.unref();
  }

  async close(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.#running;
  }

  sample(): Promise<void> {
    this.#running ??= this.#sampleAll()
      .catch((err: unknown) => {
        this.#d.logger.error({ err }, 'reading context sizes failed');
      })
      .finally(() => {
        this.#running = null;
      });
    return this.#running;
  }

  async #sampleAll(): Promise<void> {
    const { repos, localOnly, configDirs, logger } = this.#d;
    let agents = await repos.agents.listByStatus(['running', 'awaiting_permission']);
    if (localOnly && agents.length > 0) {
      const machines = await repos.agents.machineOf(agents.map((a) => a.id));
      agents = agents.filter((a) => (machines.get(a.id) ?? null) === null);
    }
    const inTurn = new Set(agents.map((a) => a.id));
    // Once more for those whose turn ended: a turn the session started itself stores no size.
    for (const [id, last] of this.#sampled) {
      if (inTurn.has(id)) continue;
      const agent = await repos.agents.findById(id);
      if (agent && agent.context?.usedTokens === last.stored) agents.push(agent);
    }
    let dirs: Promise<string[]> | null = null;
    for (const agent of agents) {
      try {
        await this.#sampleOne(agent, () => (dirs ??= configDirs()));
      } catch (err) {
        logger.warn({ err, agentId: agent.id }, 'reading an agent’s context size failed');
      }
    }
    for (const id of this.#sampled.keys()) if (!inTurn.has(id)) this.#sampled.delete(id);
  }

  async #sampleOne(agent: Agent, configDirs: () => Promise<string[]>): Promise<void> {
    const { repos } = this.#d;
    const sessionId = agent.claudeSessionId;
    // With a fresh start the file is that of the conversation the chat leaves.
    if (sessionId === null || agent.freshStart !== null) return;
    let sampled = this.#sampled.get(agent.id);
    if (sampled?.sessionId !== sessionId) {
      const path = await this.#fileOf(agent, sessionId, await configDirs());
      if (path === null) return;
      sampled = { sessionId, path, size: -1, used: null, stored: null };
      this.#sampled.set(agent.id, sampled);
    }
    const file = await open(sampled.path, 'r').catch(() => null);
    if (file === null) {
      this.#sampled.delete(agent.id);
      return;
    }
    const { size } = await file.stat().finally(() => file.close());
    if (size !== sampled.size) {
      sampled.used = await sessionFileContext(sampled.path);
      sampled.size = size;
    }
    // A new conversation without a request yet: a size in the row is the earlier one's.
    const used = sampled.used ?? (agent.context === null ? null : 0);
    if (used === null) return;
    sampled.stored = used;
    // Also when the file did not grow: the worker may have written back the size it read before.
    if (agent.context?.usedTokens === used) return;
    const maxTokens =
      agent.context?.maxTokens ??
      (await repos.agents.contextWindowOf(agent.model)) ??
      DEFAULT_WINDOW;
    await repos.agents.updateContext(agent.id, { usedTokens: used, maxTokens });
  }

  async #fileOf(agent: Agent, sessionId: string, dirs: string[]): Promise<string | null> {
    const { repos } = this.#d;
    const [project, sessions] = await Promise.all([
      repos.projects.findById(agent.projectId),
      repos.sessions.listByAgent(agent.id),
    ]);
    if (!project) return null;
    const session = sessions.findLast((s) => s.claudeSessionId === sessionId);
    return findSessionFile(sessionId, project.path, session?.configDir ?? null, dirs);
  }
}
