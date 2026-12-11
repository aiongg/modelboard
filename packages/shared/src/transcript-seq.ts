/**
 * Transcript positions (`seq`) are sparse, stable integers rather than row counters, so that
 * entries read from Claude Code's session files keep their place as the files grow:
 *
 * - Each Claude session of an agent is a band of `SPAN` numbers: `seq = ordinal * SPAN + local`,
 *   where `local` comes from the byte offset of the entry's line in the session file.
 * - Entries shown live, before they are confirmed in a file, get a provisional seq at or above
 *   `PROVISIONAL_SEQ_MIN`. They are rekeyed to their file position later.
 *
 * Every value stays below `Number.MAX_SAFE_INTEGER` (2^53).
 */
export const SPAN = 2 ** 41;

export const PROVISIONAL_SEQ_MIN = 2 ** 52;

export const isProvisionalSeq = (seq: number): boolean => seq >= PROVISIONAL_SEQ_MIN;
