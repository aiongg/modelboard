import type { AgentEntry, AgentId, SubagentStep, Timestamp } from '@modelboard/shared';
import type { FileEntry } from '../runtime/session-file.ts';

/** What Claude Code writes next to a subagent's file (`agent-<id>.meta.json`). */
export interface SubagentMeta {
  toolUseId: string;
  agentType: string | null;
  description: string | null;
  model: string | null;
  finished: boolean;
}

const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** Null when the text is not a meta file naming the tool call that started the subagent. */
export const parseSubagentMeta = (raw: string): SubagentMeta | null => {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof json !== 'object' || json === null) return null;
  const meta = json as Record<string, unknown>;
  const toolUseId = text(meta['toolUseId']);
  if (toolUseId === null) return null;
  return {
    toolUseId,
    agentType: text(meta['agentType']),
    description: text(meta['description']),
    model: text(meta['pickedEffortModel']) ?? text(meta['resolvedModel']),
    finished: meta['finished'] === true,
  };
};

/**
 * The step line from the subagent's own file: what the Agent call alone says (`base`) refined
 * with the subagent's meta, tool count and times. A finished run is done, or failed if the call
 * failed; an unfinished one keeps the call's status.
 */
export const stepFromRun = (
  base: SubagentStep,
  meta: SubagentMeta,
  entries: readonly FileEntry[],
): SubagentStep => {
  const first = entries.at(0);
  const last = entries.at(-1);
  const finished = meta.finished;
  return {
    agentType: meta.agentType ?? base.agentType,
    description: meta.description ?? base.description,
    model: meta.model ?? base.model,
    status: finished ? (base.status === 'failed' ? 'failed' : 'done') : base.status,
    startedAt: first?.createdAt ?? base.startedAt,
    endedAt: base.endedAt ?? (finished ? (last?.createdAt ?? null) : null),
    toolCount: entries.filter((e) => e.entry.kind === 'tool_call').length,
    tokens: base.tokens,
  };
};

/** The subagent's file entries as transcript entries, numbered from 1 in file order. */
export const runEntries = (agentId: AgentId, entries: Iterable<FileEntry>): AgentEntry[] => {
  const out: AgentEntry[] = [];
  for (const { entry, createdAt } of entries) {
    out.push({ ...entry, agentId, createdAt: createdAt as Timestamp, seq: out.length + 1 });
  }
  return out;
};
