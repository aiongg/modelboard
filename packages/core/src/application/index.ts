import { makeAgentUseCases } from './agents.ts';
import { makeBoardOperations } from './board-operations.ts';
import type { CoreDeps } from './deps.ts';
import { makeDiffUseCases } from './diff.ts';
import { makeFileUseCases } from './files.ts';
import { makeFsUseCases } from './fs.ts';
import { makeGithubUseCases } from './github.ts';
import { makeItemUseCases } from './items.ts';
import { makeSettingsUseCases } from './settings.ts';
import { makeSpawnAgents } from './spawn-agents.ts';
import { makeWorkspaceUseCases } from './workspaces.ts';

export const makeUseCases = (deps: CoreDeps) => ({
  workspaces: makeWorkspaceUseCases(deps),
  items: makeItemUseCases(deps),
  agents: makeAgentUseCases(deps),
  settings: makeSettingsUseCases(deps),
  fs: makeFsUseCases(deps),
  diff: makeDiffUseCases(deps),
  files: makeFileUseCases(deps),
  github: makeGithubUseCases(deps),
  spawnAgents: makeSpawnAgents(deps),
  board: makeBoardOperations(deps),
});

export type UseCases = ReturnType<typeof makeUseCases>;
