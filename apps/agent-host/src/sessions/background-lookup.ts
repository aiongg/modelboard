import type { AgentEntry, BackgroundTaskKind } from '@modelboard/shared';
import { SUBAGENT_TOOLS } from '../runtime/normalize.ts';

/** What a transcript says about a background task that the session reported only by id. */
export interface FoundTask {
  readonly kind: BackgroundTaskKind;
  readonly description: string;
  readonly toolUseId: string;
}

const BASH_ID = /Command running in background with ID: (\S+)/;
const AGENT_ID = /\bagentId: (\S+)/;

const asRecord = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * The tool call that started background task `taskId`: a Bash call whose result says
 * `Command running in background with ID: <id>`, or a sub-agent call whose result names
 * `agentId: <id>`. The description is the call's own, else the command's first line.
 */
export const findBackgroundTask = (
  entries: readonly AgentEntry[],
  taskId: string,
): FoundTask | null => {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry?.kind !== 'tool_call' || entry.result === null) continue;
    const input = asRecord(entry.input);
    if (entry.name === 'Bash' && BASH_ID.exec(entry.result.text)?.[1] === taskId) {
      const description = text(input['description']) || text(input['command']).split('\n')[0];
      return { kind: 'shell', description: description ?? '', toolUseId: entry.toolUseId };
    }
    if (SUBAGENT_TOOLS.has(entry.name) && AGENT_ID.exec(entry.result.text)?.[1] === taskId) {
      const description = text(input['description']) || text(input['subagent_type']);
      return { kind: 'agent', description, toolUseId: entry.toolUseId };
    }
  }
  return null;
};
