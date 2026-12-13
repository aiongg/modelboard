import type { Project } from '@modelboard/shared';
import type { MachinesStore } from '../lib/state/machinesStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';

/** The name of the other machine a project lives on, and whether it can be reached. */
export const projectMachine = (
  projects: ProjectsStore,
  machines: MachinesStore,
  project: Pick<Project, 'id'>,
): { machine: string | null; offline: boolean } => {
  const id = projects.machineOf(project.id);
  if (id === null) return { machine: null, offline: false };
  const machine = machines.get(id);
  return { machine: machine?.name ?? id, offline: machines.loaded && machine?.online !== true };
};
