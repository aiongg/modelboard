import type { BoardEventPublisher, EventPublisher } from '@modelboard/core';
import type { Logger } from 'pino';
import type { AgentHostClient } from './client.ts';

/**
 * The publisher for the api's own writes: publishes to browsers, and passes task journal lines
 * on to the agent host, which routes asks, answers and sub-task news to sessions. Events that
 * came from the host are not passed back.
 */
export const forwardingTaskEvents = (
  publisher: EventPublisher,
  host: Pick<AgentHostClient, 'taskEvent'>,
  logger: Pick<Logger, 'warn'>,
): EventPublisher => ({
  publish(projectId, event) {
    publisher.publish(projectId, event);
    if (event.type !== 'task.event') return;
    host.taskEvent({ projectId, event }).catch((err: unknown) => {
      logger.warn({ err, taskId: event.event.taskId }, 'passing a task event to the host failed');
    });
  },
});

/** As above for the owner's board: passes on that the settings changed, which hold the host's limits. */
export const forwardingBoardEvents = (
  publisher: BoardEventPublisher,
  host: Pick<AgentHostClient, 'taskEvent'>,
  logger: Pick<Logger, 'warn'>,
): BoardEventPublisher => ({
  publishBoard(event) {
    publisher.publishBoard(event);
    if (event.type !== 'settings.changed') return;
    host.taskEvent({ board: event }).catch((err: unknown) => {
      logger.warn({ err }, 'telling the host that the settings changed failed');
    });
  },
});
