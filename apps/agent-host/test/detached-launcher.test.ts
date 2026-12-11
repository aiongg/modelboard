import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { newAgentId } from '@modelboard/shared';
import { afterEach, expect, it, vi } from 'vitest';
import { WORKER_ENTRY } from '../src/supervisor/launcher.ts';

let dir = '';
let workerPid = 0;

afterEach(async () => {
  if (workerPid > 0) process.kill(workerPid, 'SIGKILL');
  workerPid = 0;
  await rm(dir, { recursive: true, force: true });
});

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

it('starts a worker that outlives the process group of the host that started it', async () => {
  dir = await mkdtemp(join(tmpdir(), 'mb-detached-'));
  const release = join(dir, 'release');
  const logDir = join(dir, 'logs');
  await mkdir(dirname(join(release, WORKER_ENTRY)), { recursive: true });
  await writeFile(
    join(release, WORKER_ENTRY),
    'console.log(`worker ${process.pid} ${process.argv.slice(2).join(" ")}`);\n' +
      'setInterval(() => {}, 1000);\n',
  );
  // Stands in for a login shell, whose profile could drop the test's `node` from PATH.
  const shell = join(dir, 'shell');
  await writeFile(
    shell,
    `#!/bin/sh\nPATH="${dirname(process.execPath)}:$PATH"\nshift\nexec /bin/sh -c "$@"\n`,
  );
  await chmod(shell, 0o755);

  // The host: its own process group, as under a service manager.
  const agentId = newAgentId();
  const launcherModule = join(import.meta.dirname, '../src/supervisor/launcher.ts');
  const options = { releaseDir: release, env: {}, logDir, shell };
  const host = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { DetachedWorkerLauncher } from ${JSON.stringify(launcherModule)};
       const logger = { info() {} };
       await new DetachedWorkerLauncher({ ...${JSON.stringify(options)}, logger })
         .launch(${JSON.stringify(agentId)});
       setInterval(() => {}, 1000);`,
    ],
    { detached: true, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  const hostExited = new Promise((resolve) => host.once('exit', resolve));

  const line = await vi.waitFor(
    async () => {
      const log = await readFile(join(logDir, `${agentId}.log`), 'utf8');
      expect(log).toContain('--agent');
      return log;
    },
    { timeout: 10_000 },
  );
  workerPid = Number(line.split(' ')[1]);
  expect(line).toContain(`--agent ${agentId}`);

  process.kill(-(host.pid ?? 0), 'SIGKILL');
  await hostExited;

  expect(alive(workerPid)).toBe(true);
}, 20_000);
