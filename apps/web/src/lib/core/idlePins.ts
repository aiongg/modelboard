import type { TaskStatus } from '@modelboard/shared';
import { workOfStatus } from './projectTree.ts';

/** How long a pin and what it holds stay without activity before the pin counts as idle. */
export const IDLE_PIN_MS = 72 * 60 * 60 * 1000;

export interface PinActivity {
  /** ISO time of the item's last activity. */
  readonly activityAt: string;
  readonly status: TaskStatus;
}

/**
 * A pin is idle when neither the item nor the pin has had activity for `IDLE_PIN_MS`: pinning
 * or moving it counts, so a fresh pin of an old task is not idle. One that needs you, failed or
 * works never is. `pinnedAt` null: not known, so only the item's activity counts.
 */
export const isIdlePin = (item: PinActivity, pinnedAt: string | null, now: number): boolean => {
  const stat = workOfStatus(item.status);
  if (stat.needs + stat.failed + stat.working > 0) return false;
  const last = Math.max(Date.parse(item.activityAt), pinnedAt === null ? 0 : Date.parse(pinnedAt));
  return now - last >= IDLE_PIN_MS;
};

/** `pinned` split into the pins that show and the idle ones that fold away, each in order. */
export const splitIdlePins = <T extends PinActivity>(
  pinned: readonly T[],
  pinnedAt: (item: T) => string | null,
  now: number,
): { active: T[]; idle: T[] } => {
  const active: T[] = [];
  const idle: T[] = [];
  for (const item of pinned) (isIdlePin(item, pinnedAt(item), now) ? idle : active).push(item);
  return { active, idle };
};
