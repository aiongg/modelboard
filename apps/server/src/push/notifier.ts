import type { ProjectUseCases, PushUseCases, TaskUseCases } from '@modelboard/core';
import type { PushPayload } from '@modelboard/shared';
import { taskKey } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { RealtimeHub } from '../http/realtime-hub.ts';
import { Collapser } from './collapser.ts';
import type { PushSender } from './web-push.ts';
import { TriggerTracker, triggerReason } from './triggers.ts';
import type { PushTrigger } from './triggers.ts';

export const COLLAPSE_WINDOW_MS = 60_000;
const BODY_MAX = 160;

interface Deps {
  hub: RealtimeHub;
  push: PushUseCases;
  tasks: Pick<TaskUseCases, 'getTask'>;
  projects: Pick<ProjectUseCases, 'getProject'>;
  send: PushSender;
  logger: Logger;
  windowMs?: number;
}

const clip = (text: string): string =>
  text.length > BODY_MAX ? `${text.slice(0, BODY_MAX - 1)}…` : text;

/** Sends a notification to every subscribed device when a task needs the owner. */
export class PushNotifier {
  readonly #tracker = new TriggerTracker();
  readonly #collapser: Collapser<PushPayload>;
  #unwatch: (() => void) | undefined;

  constructor(private readonly deps: Deps) {
    this.#collapser = new Collapser(deps.windowMs ?? COLLAPSE_WINDOW_MS, (_key, payload) => {
      void this.broadcast(payload);
    });
  }

  start(): void {
    this.#unwatch = this.deps.hub.watchAll(
      (_projectId, event) => {
        const trigger = this.#tracker.observe(event);
        if (trigger) void this.#notify(trigger);
      },
      () => {
        this.stop();
      },
    );
  }

  stop(): void {
    this.#unwatch?.();
    this.#unwatch = undefined;
    this.#collapser.close();
  }

  async #notify(trigger: PushTrigger): Promise<void> {
    try {
      if ((await this.deps.push.list()).length === 0) return;
      const { task } = await this.deps.tasks.getTask(trigger.taskId);
      const project = await this.deps.projects.getProject(task.projectId);
      this.#collapser.push(trigger.taskId, {
        title: `${taskKey(project.key, task.number)} ${task.title}`,
        body: clip(triggerReason(trigger)),
        tag: `task-${trigger.taskId}`,
        url: `/t/${trigger.taskId}`,
      });
    } catch (err) {
      this.deps.logger.warn(
        { err, taskId: trigger.taskId },
        'preparing a push notification failed',
      );
    }
  }

  /** Sends to every device, dropping subscriptions the push service says are gone. */
  async broadcast(payload: PushPayload): Promise<void> {
    const text = JSON.stringify(payload);
    for (const sub of await this.deps.push.list()) {
      await this.sendTo(sub, text);
    }
  }

  async sendTo(
    sub: { endpoint: string; p256dh: string; auth: string },
    text: string,
  ): Promise<boolean> {
    try {
      const result = await this.deps.send(sub, text);
      if (result === 'gone') await this.deps.push.unsubscribe(sub.endpoint);
      return result === 'sent';
    } catch (err) {
      // The error can carry the endpoint URL, which identifies the device: log the message only.
      this.deps.logger.warn(
        { message: err instanceof Error ? err.message : 'unknown' },
        'sending a push notification failed',
      );
      return false;
    }
  }
}
