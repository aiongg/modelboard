import type { MachineMovePreview, MachineMoveState, MachineSummary } from '@modelboard/shared';

const PHASE_TEXT: Record<MachineMoveState['phase'], string> = {
  checking: 'Checking the computer',
  workers: 'Waiting for running turns to finish',
  pausing: 'Pausing its writes',
  restarting: 'Restarting it',
  snapshot: 'Copying its data',
  importing: 'Adding its data here',
  resuming: 'Catching up on what it wrote meanwhile',
  failed: 'The move failed',
};

/** The move's phase in plain words. */
export const movePhaseText = (phase: MachineMoveState['phase']): string => PHASE_TEXT[phase];

/** What the owner sees about a machine's move in Settings → Machines; null when there is none. */
export const moveStatus = (
  machine: Pick<MachineSummary, 'mode' | 'move'>,
): { text: string; error: string | null; done: boolean } | null => {
  if (machine.move?.phase === 'failed') {
    return { text: movePhaseText('failed'), error: machine.move.error ?? null, done: false };
  }
  if (machine.mode === 'runner') return { text: 'Runs for this instance', error: null, done: true };
  if (machine.move) {
    return { text: `${movePhaseText(machine.move.phase)}…`, error: null, done: false };
  }
  if (machine.mode === 'moving') return { text: 'Moving…', error: null, done: false };
  return null;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The counts a preview shows before the owner confirms: projects, tasks, and agents. */
export const moveCounts = (preview: MachineMovePreview): string | null => {
  const data = preview.preview;
  if (!data) return null;
  const projects = data.projects.length;
  const tasks = data.counts['tasks'] ?? 0;
  const agents = data.counts['agents'] ?? 0;
  return [
    plural(projects, 'project', 'projects'),
    plural(tasks, 'task', 'tasks'),
    plural(agents, 'chat or session', 'chats and sessions'),
  ].join(' · ');
};

/**
 * One line per project that joins the numbering of a project here, whose tasks get new numbers
 * (the old keys keep working).
 */
export const moveJoins = (preview: MachineMovePreview): string[] =>
  preview.joins.map((join) => {
    const path = preview.preview?.projects.find((p) => p.id === join.projectId)?.path;
    return `${join.key ?? path ?? 'A project'}: tasks take ${join.joinsKey} numbers`;
  });
