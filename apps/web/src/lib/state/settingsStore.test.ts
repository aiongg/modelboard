import {
  DEFAULT_SETTINGS,
  EFFORTS,
  type Effort,
  type MachineId,
  type ModelOption,
  type ProjectId,
  type Settings,
} from '@modelboard/shared';
import { expect, it, vi } from 'vitest';
import { createHttpClient } from '../api/httpClient.ts';
import { createHttpSettingsGateway } from '../api/httpSettingsGateway.ts';
import { accountGroups } from '../core/accountGroups.ts';
import type { SettingsGateway } from '../ports/settingsGateway.ts';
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
  const http = createHttpClient({ fetch: fetch as unknown as typeof globalThis.fetch });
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

it('sets only hub accounts as the default for new chats while a moved machine is present', async () => {
  const writes: { path: string; body: unknown }[] = [];
  let hub = { ...DEFAULT_SETTINGS };
  const managed = (name: string, active: boolean) => ({
    name,
    email: null,
    plan: null,
    signedIn: true,
    active,
    login: null,
  });
  const fetch = vi.fn((path: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      const body: unknown = JSON.parse(init.body as string);
      writes.push({ path, body });
      hub = { ...hub, ...(body as Partial<typeof hub>) };
    }
    if (path === '/api/settings') return json({ settings: hub });
    if (path === '/api/accounts') {
      const picker = (name: string, active: boolean) => ({
        name,
        label: name,
        identity: null,
        signedIn: true,
        active,
      });
      return json({ accounts: [picker('main', true), picker('work', false)] });
    }
    if (path === '/api/claude-accounts?machine=mac') {
      return json({ accounts: [managed('a', true), managed('b', false)] });
    }
    if (path.startsWith('/api/models')) return json({ models: [model('opus')] });
    return json({ retention: [] });
  });
  const http = createHttpClient({ fetch: fetch as unknown as typeof globalThis.fetch });
  const settings = new SettingsStore(createHttpSettingsGateway(http));
  settings.setHeld([mac]);
  await settings.load();
  await settings.loadHeld(mac);

  // The new-chat default lists the hub's accounts only.
  expect(settings.accounts.map((a) => a.name)).toEqual(['main', 'work']);
  const answer = (accounts: ReturnType<typeof managed>[]) => ({
    accounts,
    loading: false,
    error: null,
  });
  const groups = () =>
    accountGroups({
      instances: [
        { machine: null, name: 'This computer', online: true },
        { machine: mac, name: 'Mac', online: true, held: true },
      ],
      answers: new Map([
        [null, answer([managed('main', true), managed('work', false)])],
        [mac, answer([managed('a', true), managed('b', false)])],
      ]),
      settings: (machine) => settings.of(machine).settings,
    });
  // Only the hub's group offers a default choice.
  expect(groups().map((g) => g.ownSettings)).toEqual([true, false]);

  await settings.update({ defaultAccount: 'work' });

  expect(writes).toEqual([{ path: '/api/settings', body: { defaultAccount: 'work' } }]);
  expect(settings.settings.defaultAccount).toBe('work');
  // The moved machine's chats still follow its active account.
  const [, onMac] = groups();
  expect(onMac?.followsActive).toBe(true);
  expect(onMac?.rows?.find((r) => r.isDefault)?.name).toBe('a');
});

it('does not let a reload overwrite a save that is still out', async () => {
  let finishSave: (settings: Settings) => void = () => undefined;
  const gateway = {
    getSettings: () => Promise.resolve({ ...DEFAULT_SETTINGS, chatFullPercent: 90 }),
    updateSettings: () =>
      new Promise<Settings>((resolve) => {
        finishSave = resolve;
      }),
  } as unknown as SettingsGateway;
  const store = new SettingsStore(gateway);
  const saving = store.update({ chatFullPercent: 80 });
  await store.reloadSettings();
  expect(store.settings.chatFullPercent).toBe(80);
  finishSave({ ...DEFAULT_SETTINGS, chatFullPercent: 80 });
  await saving;
  await store.reloadSettings();
  expect(store.settings.chatFullPercent).toBe(90);
});
