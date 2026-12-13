import type { SubagentStep } from '@modelboard/shared';

/** "4s", "2m 5s", "1h 3m". */
export const formatElapsed = (ms: number): string => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

/** "Explore", or "Agent" when the call named no type. */
export const subagentTitle = (step: SubagentStep): string => step.agentType ?? 'Agent';

/**
 * The detail after a finished sub-agent's description: "12s · 5 tools". Empty while it runs,
 * and for parts not known.
 */
export const subagentStats = (step: SubagentStep): string => {
  if (step.status === 'running') return '';
  const parts: string[] = [];
  if (step.startedAt !== null && step.endedAt !== null) {
    parts.push(formatElapsed(Date.parse(step.endedAt) - Date.parse(step.startedAt)));
  }
  if (step.toolCount > 0)
    parts.push(`${step.toolCount} ${step.toolCount === 1 ? 'tool' : 'tools'}`);
  return parts.join(' · ');
};
