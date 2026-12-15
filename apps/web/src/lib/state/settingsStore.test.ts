import {
  DEFAULT_SETTINGS,
  EFFORTS,
  type Effort,
  type MachineId,
  type ModelOption,
  type ProjectId,
} from '@modelboard/shared';
import { expect, it, vi } from 'vitest';
import { createHttpClient } from '../api/httpClient.ts';
import { createHttpSettingsGateway } from '../api/httpSettingsGateway.ts';
import { MachineRouter } from '../api/machineRouter.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import type { SaveQueue } from '../sync/saveQueue.ts';
import type { AgentsStore } from './agentsStore.svelte.ts';
import { ProjectChats } from './projectChats.svelte.ts';
import { SettingsStore } from './settingsStore.svelte.ts';

const mac = 'mac' as MachineId;
const model = (id: string, efforts: Effort[] = [...EFFORTS]): ModelOption => ({
  id,
  displayName: id,
  efforts,
  defaultEffort: efforts.at(-1) ?? 'medium',
});
const json = (body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } }),
  );
const noIds: KeyedStorage<MachineId> = {
  loadAll: () => [],
  save: () => undefined,
  remove: () => undefined,
};

it('gives a moved machine’s chats its own accounts and models, and no hub account', async () => {
  const requests: string[] = [];
  const fetch = vi.fn((path: string) => {
    requests.push(path);
    if (path === '/api/settings') {
      const settings = {
        ...DEFAULT_SETTINGS,
        defaultAccount: 'a',
        defaultModel: 'opus',
        defaultEffort: 'max',
      };
      return json({ settings });
    }
    if (path === '/api/accounts') {
      return json({
        accounts: [{ name: 'a', label: 'Hub', identity: null, signedIn: true, active: true }],
      });
    }
    if (path === '/api/models') return json({ models: [model('opus')] });
    if (path === '/api/claude-accounts?machine=mac') {
      const account = (name: string, active: boolean) => ({
        name,
        email: `${name}@mac.test`,
        plan: 'max',
        signedIn: true,
        active,
        login: null,
      });
      return json({ accounts: [account('a', false), account('work', true)] });
    }
    if (path === '/api/models?machine=mac') {
      return json({ models: [model('sonnet', ['low', 'high']), model('haiku')] });
    }
    return json({ retention: [] });
  });
  const router = new MachineRouter(noIds);
  router.setHeld([mac]);
  const http = createHttpClient({ fetch: fetch as unknown as typeof globalThis.fetch, router });
  const settings = new SettingsStore(createHttpSettingsGateway(http));
  settings.setHeld([mac]);
  await settings.load();
  await settings.loadHeld(mac);

  expect(requests).toContain('/api/claude-accounts?machine=mac');
  expect(requests).toContain('/api/models?machine=mac');
  const onMac = settings.of(mac);
  expect(onMac.accounts.map((a) => [a.label, a.identity, a.active])).toEqual([
    ['a', 'a@mac.test', false],
    ['work', 'work@mac.test', true],
  ]);
  expect(onMac.models.map((m) => m.id)).toEqual(['sonnet', 'haiku']);
  // The hub's model isn't offered there: the machine's first, with an effort it has.
  expect(onMac.settings).toMatchObject({
    defaultAccount: null,
    defaultModel: 'sonnet',
    defaultEffort: 'high',
  });

  // A new chat there sends no account, so the machine starts it on its active one.
  const enqueue = vi.fn<SaveQueue['enqueue']>();
  const chats = new ProjectChats({
    projectId: crypto.randomUUID() as ProjectId,
    queue: { enqueue } as unknown as SaveQueue,
    agents: { addLocal: vi.fn() } as unknown as AgentsStore,
  });
  chats.createChat(onMac.settings);
  const op = enqueue.mock.calls[0]?.[0];
  expect(op?.kind).toBe('createAgent');
  expect(op?.kind === 'createAgent' && op.input).not.toHaveProperty('account');
  // The hub's own chats keep its default.
  expect(settings.of(null).settings.defaultAccount).toBe('a');
});
