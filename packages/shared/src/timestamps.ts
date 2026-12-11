import { z } from 'zod';

/** ISO-8601 UTC timestamp, e.g. `2026-12-11T09:30:00.000Z`. */
export const Timestamp = z.iso.datetime().brand<'Timestamp'>();
export type Timestamp = z.infer<typeof Timestamp>;

export const toTimestamp = (date: Date): Timestamp => date.toISOString() as Timestamp;
