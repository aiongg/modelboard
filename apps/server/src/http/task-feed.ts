import { briefExcerpt, feedAgent } from '@modelboard/core';
import type { ProjectEvent, TaskFeedMessage, TaskFeedSnapshot } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { RealtimeHub } from './realtime-hub.ts';

/** The feed's form of a project event, or undefined when the feed does not carry it. */
export const toFeedMessage = (event: ProjectEvent): TaskFeedMessage | undefined => {
  switch (event.type) {
    case 'task.upserted':
    case 'ask.upserted':
      return event;
    case 'task.event':
      return event.event.type === 'dependency_added' || event.event.type === 'dependency_removed'
        ? event
        : undefined;
    case 'agent.upserted':
      return { type: 'agent.upserted', agent: feedAgent(event.agent) };
    case 'board.item_upserted':
    case 'card.upserted': {
      const brief = briefExcerpt(event.item);
      return brief && { type: 'brief.upserted', brief };
    }
    default:
      return undefined;
  }
};

/**
 * Subscribes one browser to the task feed: a snapshot, then every project's task, ask,
 * dependency, agent and note-card changes. Events published while the snapshot is read are
 * held and sent after it, so nothing between the read and the subscription is lost.
 */
export const subscribeTaskFeed = (
  hub: RealtimeHub,
  load: () => Promise<TaskFeedSnapshot>,
  logger: Logger,
  send: (message: TaskFeedMessage) => void,
  end: () => void,
): (() => void) => {
  let held: TaskFeedMessage[] | null = [];
  let closed = false;
  const unwatch = hub.watchAll((_projectId, event) => {
    const message = toFeedMessage(event);
    if (!message) return;
    if (held) held.push(message);
    else send(message);
  }, end);
  load().then(
    (snapshot) => {
      if (closed) return;
      send({ type: 'snapshot', ...snapshot });
      const pending = held ?? [];
      held = null;
      for (const message of pending) send(message);
    },
    (err: unknown) => {
      logger.error({ err }, 'reading the task feed failed');
      // The browser reconnects and reads again.
      if (!closed) end();
    },
  );
  return () => {
    closed = true;
    unwatch();
  };
};
