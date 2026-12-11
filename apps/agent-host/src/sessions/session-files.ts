import type { Clock, Repositories } from '@modelboard/core';
import type { AgentId, EntryId } from '@modelboard/shared';
import type { Logger } from 'pino';
import { SessionFileIndex } from '../runtime/session-file.ts';
import { transcriptPath } from './transcripts.ts';

/** Where a mark sits: its session (null before the agent has one) and the item it follows. */
export interface MarkAnchor {
  sessionOrdinal: number | null;
  /** Null only while the session has nothing yet: such marks go before everything in it. */
  afterEntryId: EntryId | null;
}

/** The agent's latest Claude session and an up-to-date index of its file. */
export interface CurrentSession {
  ordinal: number | null;
  index: SessionFileIndex | null;
}

export interface SessionFiles {
  current(agentId: AgentId): Promise<CurrentSession>;
}

export const anchorAtEnd = (session: CurrentSession): MarkAnchor => ({
  sessionOrdinal: session.ordinal,
  afterEntryId: session.index?.lastEntryId ?? null,
});

/** Finds an agent's latest session file where its recorded config dir keeps it. */
export class AgentSessionFiles implements SessionFiles {
  readonly #repos: Repositories;
  readonly #clock: Clock;
  readonly #defaultConfigDir: string;
  readonly #logger: Pick<Logger, 'warn'>;

  constructor(
    repos: Repositories,
    clock: Clock,
    defaultConfigDir: string,
    logger: Pick<Logger, 'warn'>,
  ) {
    this.#repos = repos;
    this.#clock = clock;
    this.#defaultConfigDir = defaultConfigDir;
    this.#logger = logger;
  }

  async current(agentId: AgentId): Promise<CurrentSession> {
    const agent = await this.#repos.agents.findById(agentId);
    if (!agent || agent.claudeSessionId === null) return { ordinal: null, index: null };
    const [workspace, session] = await Promise.all([
      this.#repos.workspaces.findById(agent.workspaceId),
      this.#repos.sessions.upsert(agentId, agent.claudeSessionId, this.#clock.now()),
    ]);
    if (!workspace) return { ordinal: session.ordinal, index: null };
    const path = transcriptPath(
      session.configDir ?? this.#defaultConfigDir,
      workspace.path,
      session.claudeSessionId,
    );
    const index = new SessionFileIndex(path, this.#logger);
    try {
      await index.update();
    } catch (err) {
      this.#logger.warn({ err, agentId, path }, 'reading the session file failed');
    }
    return { ordinal: session.ordinal, index };
  }
}
