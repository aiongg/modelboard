import { isProvisionalSeq, type Agent } from '@modelboard/shared';
import { isBusy } from './agentStatus.ts';
import { canFork } from './fork.ts';
import type { TranscriptGroup } from './transcript.ts';

/**
 * A chat can be rewound to this group: a message it can be forked before, whose line is in
 * Claude's session file (a final `seq`), so the session can be cut there.
 */
export const canRewind = (group: TranscriptGroup): boolean =>
  canFork(group) && group.kind === 'user' && group.seq !== null && !isProvisionalSeq(group.seq);

/** What the confirm step says: what leaves the conversation, and what stops first. */
export const rewindWarning = (
  agent: Pick<Agent, 'status' | 'backgroundJobs' | 'backgroundTasks'>,
): string[] => {
  const lines = [
    'Rewind to here? This message and everything after it leave the conversation. Files are not changed.',
  ];
  if (isBusy(agent.status)) lines.push('The running turn stops first.');
  const jobs = agent.backgroundJobs;
  if (jobs > 0) {
    const described = agent.backgroundTasks
      .slice(0, jobs)
      .map((task) => task.description.trim())
      .filter((description) => description !== '');
    const stop = `${jobs} running ${jobs === 1 ? 'job' : 'jobs'} will stop`;
    lines.push(described.length > 0 ? `${stop}: ${described.join('; ')}` : `${stop}.`);
  }
  return lines;
};
