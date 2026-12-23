import type { AgentUseCases } from '@modelboard/core';
import type { ActiveAgentsSnapshot } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { AgentHostClient } from '../agent-host/client.ts';
import type { RealtimeHub } from './realtime-hub.ts';
import { SnapshotFeed } from './snapshot-feed.ts';

/** A process that ends, and an hour without work, publish no event. */
const REFRESH_MS = 30_000;

/** The Agents screen's list; read only while a browser shows that screen. */
export class ActiveAgentsFeed extends SnapshotFeed<ActiveAgentsSnapshot> {
  constructor(
    hub: RealtimeHub,
    agents: Pick<AgentUseCases, 'listActive'>,
    host: Pick<AgentHostClient, 'liveAgents'>,
    logger: Logger,
    delayMs?: number,
  ) {
    super(hub, logger, {
      load: async () => {
        // Without the host the list still has the agents at work or active within the hour.
        const live = await host.liveAgents().catch((err: unknown) => {
          logger.warn({ err }, 'reading the running agents failed');
          return [];
        });
        return { agents: await agents.listActive(live) };
      },
      touches: (event) => event.type === 'agent.upserted' || event.type === 'task.upserted',
      delayMs,
      refreshMs: REFRESH_MS,
    });
  }
}
