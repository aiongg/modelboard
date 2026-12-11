import type { MachineId } from '@modelboard/shared';
import type { HistoryConversationView, HistoryGroupView } from '../components/types.ts';
import {
  formatHistoryDate,
  formatTokens,
  highlightedRuns,
  parseChunkRef,
  type MergedConversation,
  type MergedHitGroup,
} from '../lib/core/history.ts';
import type { MachinesStore } from '../lib/state/machinesStore.svelte.ts';

/** What the reader hands the shell to start a chat with an earlier conversation as context. */
export interface ContinueRequest {
  readonly machine: MachineId | null;
  /** The project folder, on `machine`. */
  readonly folder: string;
  /** The new chat's draft. */
  readonly text: string;
  /** Attached to the draft. */
  readonly file: File;
}

export const THIS_MACHINE_NAME = 'This server';

export const machineName = (machines: MachinesStore, machine: MachineId | null): string =>
  machine === null ? THIS_MACHINE_NAME : (machines.get(machine)?.name ?? machine);

const facts = (...values: (string | null | undefined)[]): string[] =>
  values.filter((v): v is string => v !== null && v !== undefined && v !== '');

/** A search result as the screen shows it; `machine` names its machine, or is null to hide it. */
export const hitGroupView = (group: MergedHitGroup, machine: string | null): HistoryGroupView => ({
  key: group.key,
  title: group.title,
  facts: facts(group.project?.name, group.account, formatHistoryDate(group.start), machine),
  hits: group.hits.map((hit) => ({
    key: hit.ref,
    agent: hit.agent ? `${hit.agent.type ?? 'Unknown'} subagent` : null,
    runs: highlightedRuns(hit.snippet),
  })),
});

export const conversationView = (
  conversation: MergedConversation,
  machine: string | null,
): HistoryConversationView => ({
  key: conversation.key,
  title: conversation.title,
  facts: facts(
    conversation.project?.name,
    formatHistoryDate(conversation.end ?? conversation.start),
    `${String(conversation.turns)} turn${conversation.turns === 1 ? '' : 's'}`,
    `${formatTokens(conversation.tokens)} tokens`,
    machine,
  ),
});

/** Where a result opens: the conversation or subagent of the hit, at its chunk. */
export const hitTarget = (
  group: Pick<MergedHitGroup, 'id' | 'machine'>,
  hit: string | null,
): { machine: MachineId | null; id: string; at: number | null } => {
  const ref = hit === null ? null : parseChunkRef(hit);
  return ref === null
    ? { machine: group.machine, id: group.id, at: null }
    : { machine: group.machine, id: ref.id, at: ref.seq };
};
