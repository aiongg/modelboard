import type { AgentEntry, AgentId, SubagentStep, Timestamp } from '@modelboard/shared';
import type { FileEntry } from '../runtime/session-file.ts';

/** What Claude Code writes next to a subagent's file (`agent-<id>.meta.json`). */
export interface SubagentMeta {
  toolUseId: string;
  agentType: string | null;
  description: string | null;
  model: string | null;
  finished: boolean;
  /** The user stopped the run. */
  stoppedByUser: boolean;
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
    model: text(meta['model']) ?? text(meta['pickedEffortModel']),
    finished: meta['finished'] === true,
    stoppedByUser: meta['stoppedByUser'] === true,
  };
};

/** What the step line needs of a subagent's file. */
export interface RunSummary {
  toolCount: number;
  firstAt: Timestamp | null;
  lastAt: Timestamp | null;
}

export const summariseRun = (entries: Iterable<FileEntry>): RunSummary => {
  let toolCount = 0;
  let firstAt: Timestamp | null = null;
  let lastAt: Timestamp | null = null;
  for (const { entry, createdAt } of entries) {
    if (entry.kind === 'tool_call') toolCount++;
    firstAt ??= createdAt;
    lastAt = createdAt;
  }
  return { toolCount, firstAt, lastAt };
};

/**
 * The step line from the subagent's own file: what the Agent call alone says (`base`) refined
 * with the meta and the file's summary. A finished run is done (failed if the call failed,
 * unless the user stopped it). An unfinished run is running only while a worker is; without
 * one, nothing will finish it, so it shows as ended at its last entry.
 */
export const stepFromRun = (
  base: SubagentStep,
  meta: SubagentMeta,
  run: RunSummary,
  workerLive: boolean,
): SubagentStep => {
  const ended = meta.finished || (base.status === 'running' && !workerLive);
  let status = base.status;
  if (meta.finished) status = base.status === 'failed' && !meta.stoppedByUser ? 'failed' : 'done';
  else if (ended) status = 'done';
  return {
    agentType: meta.agentType ?? base.agentType,
    description: meta.description ?? base.description,
    model: meta.model ?? base.model,
    status,
    startedAt: run.firstAt ?? base.startedAt,
    endedAt: base.endedAt ?? (ended ? run.lastAt : null),
    toolCount: run.toolCount,
    tokens: base.tokens,
  };
};

/** The subagent's file entries as transcript entries, numbered from 1 in file order. */
export const runEntries = (agentId: AgentId, entries: Iterable<FileEntry>): AgentEntry[] => {
  const out: AgentEntry[] = [];
  for (const { entry, createdAt } of entries) {
    out.push({ ...entry, agentId, createdAt, seq: out.length + 1 });
  }
  return out;
};
