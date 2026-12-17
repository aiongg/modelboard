import type { Effort } from '@modelboard/shared';

export interface RunChoice {
  readonly model: string;
  readonly effort: Effort;
}

export const sameRun = (a: RunChoice, b: RunChoice): boolean =>
  a.model === b.model && a.effort === b.effort;

/**
 * What the chat's next turn runs on once the server has this device's messages: the change the
 * newest unsent message carries, else the agent's model and effort.
 */
export const appliedRun = (
  agent: RunChoice,
  outbox: readonly { readonly run?: RunChoice | undefined }[],
): RunChoice => outbox.findLast((m) => m.run)?.run ?? { model: agent.model, effort: agent.effort };

/** The picker's choice: `shown` on the chip, and where its reset goes back to while it differs. */
export interface RunView {
  readonly shown: RunChoice;
  readonly resetTo: RunChoice | null;
}

/** A choice not sent yet (`pending`) shows over the applied one, with a reset back to it. */
export const runView = (applied: RunChoice, pending: RunChoice | undefined): RunView =>
  pending === undefined || sameRun(pending, applied)
    ? { shown: applied, resetTo: null }
    : { shown: pending, resetTo: applied };
