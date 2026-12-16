import { makePushUseCases } from './push.ts';
import { makeAgentUseCases } from './agents.ts';
import { makeAutoAccountUseCases } from './auto-account.ts';
import { makeBoardOperations } from './board-operations.ts';
import type { CoreDeps } from './deps.ts';
import { makeDiffUseCases } from './diff.ts';
import { makeFileUseCases } from './files.ts';
import { makeFsUseCases } from './fs.ts';
import { makeGithubUseCases } from './github.ts';
import { makeItemUseCases } from './items.ts';
import { makeSearchUseCases } from './search.ts';
import { makeSettingsUseCases } from './settings.ts';
import { makeSpawnAgents } from './spawn-agents.ts';
import { makeTaskSessionUseCases } from './task-sessions.ts';
import { makeTaskUseCases } from './tasks.ts';
import { makeProjectUseCases } from './projects.ts';
import { makeMachineOutboxUseCases } from './machine-outbox.ts';

export const makeUseCases = (deps: CoreDeps) => ({
  projects: makeProjectUseCases(deps),
  items: makeItemUseCases(deps),
  agents: makeAgentUseCases(deps),
  autoAccount: makeAutoAccountUseCases(deps),
  search: makeSearchUseCases(deps),
  settings: makeSettingsUseCases(deps),
  fs: makeFsUseCases(deps),
  diff: makeDiffUseCases(deps),
  files: makeFileUseCases(deps),
  github: makeGithubUseCases(deps),
  spawnAgents: makeSpawnAgents(deps),
  board: makeBoardOperations(deps),
  push: makePushUseCases(deps),
  tasks: makeTaskUseCases(deps),
  taskSessions: makeTaskSessionUseCases(deps),
  machineOutbox: makeMachineOutboxUseCases(deps),
});

export type UseCases = ReturnType<typeof makeUseCases>;
