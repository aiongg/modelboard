import { toTimestamp, type Timestamp } from '@modelboard/shared';

export const nowTimestamp = (): Timestamp => toTimestamp(new Date());
