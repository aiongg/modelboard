import { toTimestamp } from '@modelboard/shared';
import type { Clock } from '../domain/ports.ts';

export const systemClock: Clock = { now: () => toTimestamp(new Date()) };
