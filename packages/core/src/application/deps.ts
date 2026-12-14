import type { MachineId, ProjectId } from '@modelboard/shared';
import { NotFoundError } from '../domain/errors.ts';
import type {
  AccountDirectory,
  BoardEventPublisher,
  Clock,
  EventPublisher,
  IoPorts,
  ProjectIo,
  QuotaSource,
  Repositories,
  TransactionRunner,
  TranscriptReader,
} from '../domain/ports.ts';

/** Everything the use cases need; each factory takes the parts it uses. */
export interface CoreDeps {
  /** Repositories outside any transaction, for reads. */
  repos: Repositories;
  tx: TransactionRunner;
  clock: Clock;
  events: EventPublisher;
  /** The owner's board: closing a task takes it off. */
  boardEvents: BoardEventPublisher;
  accounts: AccountDirectory;
  quota: QuotaSource;
  transcripts: TranscriptReader;
  /** The project's folder and the ports of its computer; NotFoundError for an unknown project. */
  io: (projectId: ProjectId) => Promise<ProjectIo>;
  /** The ports of a paired machine, or of this computer for null. */
  ioOfMachine: (machineId: MachineId | null) => IoPorts;
}

export type IoDeps = Pick<CoreDeps, 'io' | 'ioOfMachine'>;

/** `io` and `ioOfMachine`, finding each project's computer by its `machineId`. */
export const projectIoDeps = (
  repos: Pick<Repositories, 'projects'>,
  ioOfMachine: (machineId: MachineId | null) => IoPorts,
): IoDeps => ({
  ioOfMachine,
  io: async (projectId) => {
    const project = await repos.projects.findById(projectId);
    if (!project) throw new NotFoundError('project', projectId);
    return { ...ioOfMachine(project.machineId), root: project.path };
  },
});

/** Every project's folder read through `ports`, the ones of this computer. */
export const localIoDeps = (repos: Pick<Repositories, 'projects'>, ports: IoPorts): IoDeps =>
  projectIoDeps(repos, () => ports);
