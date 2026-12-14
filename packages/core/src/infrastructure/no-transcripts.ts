import type { TranscriptReader } from '../domain/ports.ts';

/** A reader for processes and tests without transcripts: every agent's is empty. */
export const NO_TRANSCRIPTS: TranscriptReader = {
  listFirst: () => Promise.resolve([]),
  listRecent: () => Promise.resolve([]),
  stepEntries: () => Promise.resolve([]),
  findEntry: () => Promise.resolve(null),
};
