import { newAgentId, newProjectId, untildify } from '@modelboard/shared';
import type { Agent, AgentId, Effort, ModelId, ProjectEvent, ProjectId } from '@modelboard/shared';
import { buildAgent } from '../domain/agent.ts';
import { machineAutoAccount, resolveDefaultAccount } from './agents.ts';
import { InvalidInputError, NotFoundError } from '../domain/errors.ts';
import type { CoreDeps } from './deps.ts';
import { ensureOpenProject } from './projects.ts';

export const SPAWN_MAX = 8;

export interface SpawnAgentSpec {
  title: string;
  /** Absolute or `~` path; defaults to the parent's project. */
  projectPath?: string | undefined;
  model?: ModelId | undefined;
  effort?: Effort | undefined;
}

/**
 * Creates agents opened by another agent, as chats; a spec with another folder opens (or
 * creates) that project. Model, effort and account default to the parent's; while this computer's
 * account is chosen automatically (`Settings.autoAccount`), the account is the current one.
 * Results follow the specs' order. Starting the agents is the caller's job.
 */
export const makeSpawnAgents =
  ({ repos, tx, clock, events, accounts, ioOfMachine }: CoreDeps) =>
  async (parentAgentId: AgentId, specs: readonly SpawnAgentSpec[]): Promise<Agent[]> => {
    if (specs.length < 1 || specs.length > SPAWN_MAX) {
      throw new InvalidInputError(`Open between 1 and ${SPAWN_MAX} agents at a time`);
    }
    const parent = await repos.agents.findById(parentAgentId);
    if (!parent) throw new NotFoundError('agent', parentAgentId);
    // Other folders are on the parent's computer.
    const parentProject = await repos.projects.findById(parent.projectId);
    if (!parentProject) throw new NotFoundError('project', parent.projectId);
    const { machineId } = parentProject;
    const settings = await repos.settings.get();
    const account = !settings.autoAccount
      ? parent.account
      : machineId === null
        ? await resolveDefaultAccount(settings, accounts, parentProject)
        : (machineAutoAccount(settings, machineId) ?? parent.account);
    const { fs } = ioOfMachine(machineId);
    const home = specs.some((s) => s.projectPath !== undefined) ? await fs.home() : '';
    const realPaths = await Promise.all(
      specs.map((s) =>
        s.projectPath === undefined
          ? Promise.resolve(undefined)
          : fs.realDir(untildify(s.projectPath, home)),
      ),
    );

    const { spawned, published } = await tx.run(async (r) => {
      const toPublish: { projectId: ProjectId; event: ProjectEvent }[] = [];
      const now = clock.now();
      const touched = new Set<ProjectId>();
      const results: Agent[] = [];
      for (const [index, spec] of specs.entries()) {
        const realPath = realPaths[index];
        let projectId = parentProject.id;
        if (realPath !== undefined && realPath !== parentProject.path) {
          const { project } = await ensureOpenProject(r, newProjectId(), machineId, realPath, now);
          projectId = project.id;
          if (!touched.has(projectId)) {
            touched.add(projectId);
            toPublish.push({ projectId, event: { type: 'project.upserted', project } });
          }
        }
        const agent = buildAgent(
          {
            id: newAgentId(),
            projectId,
            title: spec.title,
            model: spec.model ?? parent.model,
            effort: spec.effort ?? parent.effort,
            account,
            parentAgentId: parent.id,
          },
          now,
        );
        await r.agents.insert(agent);
        results.push(agent);
        toPublish.push({ projectId, event: { type: 'agent.upserted', agent } });
      }
      return { spawned: results, published: toPublish };
    });
    for (const { projectId, event } of published) events.publish(projectId, event);
    return spawned;
  };

export type SpawnAgents = ReturnType<typeof makeSpawnAgents>;
