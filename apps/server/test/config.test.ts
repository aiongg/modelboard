import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

let dir: string;
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('config', () => {
  it("keeps a throwaway instance's machine pairings beside its database", () => {
    dir = mkdtempSync(join(tmpdir(), 'modelboard-config-'));
    const env = { XDG_CONFIG_HOME: join(dir, 'config'), DATABASE_PATH: join(dir, 'run/db.sqlite') };

    const installed = loadConfig(env);
    expect(installed.pairedMachinesFile).toBe(join(dir, 'config/modelboard/paired-machines.json'));
    expect(installed.hubLinkFile).toBe(join(dir, 'config/modelboard/hub-link.json'));

    const throwaway = loadConfig({ ...env, AUTH_MODE: 'disabled' });
    expect(throwaway.pairedMachinesFile).toBe(join(dir, 'run/paired-machines.json'));
    expect(throwaway.hubLinkFile).toBe(join(dir, 'run/hub-link.json'));
  });
});
