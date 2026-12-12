import { newAgentId } from '@modelboard/shared';
import { expect, it } from 'vitest';
import { systemdRunArgs } from '../src/supervisor/launcher.ts';

it('passes secrets to the worker unit by name, keeping their values off the command line', () => {
  const args = systemdRunArgs({
    agentId: newAgentId(),
    release: '/release',
    memoryMax: '4G',
    env: { DATABASE_PATH: '/data/modelboard.sqlite' },
    passEnv: ['DATABASE_URL'],
    shell: '/bin/zsh',
  });

  expect(args).toContain('--setenv=DATABASE_PATH=/data/modelboard.sqlite');
  expect(args).toContain('--setenv=DATABASE_URL');
  expect(args.filter((a) => a.startsWith('--setenv=DATABASE_URL='))).toEqual([]);
});
