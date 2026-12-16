import {
  DEFAULT_SETTINGS,
  newAgentId,
  newProjectId,
  newTaskId,
  type MachineId,
} from '@modelboard/shared';
import { expect, it, vi } from 'vitest';
import { createHttpClient } from '../lib/api/httpClient.ts';
import { createHttpSettingsGateway } from '../lib/api/httpSettingsGateway.ts';
import type { TaskWrite } from '../lib/core/taskWrites.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import { ProjectChats } from '../lib/state/projectChats.svelte.ts';
import { SettingsStore } from '../lib/state/settingsStore.svelte.ts';
import { TasksStore } from '../lib/state/tasksStore.svelte.ts';
import type { SaveQueue } from '../lib/sync/saveQueue.ts';
import { parseRoute } from '../lib/routing/routes.ts';
import {
  newChatProject,
  openItemProject,
  parseChatConfig,
  saveTodo,
  screenAccount,
  screenFolder,
  serializeChatConfig,
  startFromScreen,
} from './newChat.ts';

it('saves a draft as a top-level to-do with the text as its brief and starts no session', () => {
  const pushed: TaskWrite[] = [];
  const tasks = new TasksStore({
    writes: { pending: [], push: (w: TaskWrite) => pushed.push(w) },
    opened: { loadAll: () => [], save: () => undefined, remove: () => undefined },
  } as never);
  const folder = newProjectId();
  const placed: unknown[] = [];
  const deps = {
    tasks,
    slots: { place: (ref: unknown, index: number) => placed.push([ref, index]) },
  } as never;
  const text = '\nFix the login timeout\n\nIt logs out after a minute on phones.';

  const id = saveTodo(deps, folder, text, 3);

  expect(pushed).toHaveLength(1);
  expect(pushed[0]).toMatchObject({
    kind: 'create',
    projectId: folder,
    input: { id, title: 'Fix the login timeout', brief: text },
  });
  expect(pushed[0]).not.toHaveProperty('input.parentId');
  expect(placed).toEqual([[{ kind: 'task', id }, 3]]);
});

it('defaults a new chat to the project of the task or chat on screen', () => {
  const taskProject = newProjectId();
  const chatProject = newProjectId();
  const open = { taskProject: () => taskProject, agentProject: () => chatProject };

  expect(openItemProject(parseRoute(`/t/${newTaskId()}`), open)).toBe(taskProject);
  expect(openItemProject(parseRoute(`/c/${newAgentId()}`), open)).toBe(chatProject);
  expect(openItemProject(parseRoute('/'), open)).toBeNull();
});

it('starts in the folder of the task or chat on screen, else the project’s usual one', () => {
  const here = newProjectId();
  const onM2 = newProjectId();
  const elsewhere = newProjectId();
  const projects = { membersOf: () => [here, onM2], folderFor: () => here };

  expect(screenFolder(projects, here, onM2)).toBe(onM2);
  expect(screenFolder(projects, here, null)).toBe(here);
  expect(screenFolder(projects, here, elsewhere)).toBe(here);
});

it('creates a new task, and starts a chat, in the chosen machine’s folder', () => {
  const pushed: TaskWrite[] = [];
  const tasks = new TasksStore({
    writes: { pending: [], push: (w: TaskWrite) => pushed.push(w) },
    opened: { loadAll: () => [], save: () => undefined, remove: () => undefined },
  } as never);
  const onM2 = newProjectId();
  const boardsOf: unknown[] = [];
  const placed: unknown[] = [];
  const deps = {
    boards: {
      get: (id: unknown) => {
        boardsOf.push(id);
        return { createChat: () => newAgentId() };
      },
    },
    agents: { send: () => undefined },
    tasks,
    slots: { place: (ref: unknown) => placed.push(ref) },
  } as never;
  const config = { model: 'opus', effort: 'high', account: 'work' } as const;

  startFromScreen(deps, { folder: onM2, task: 'new', slot: 0 }, 'Design review', config);
  startFromScreen(deps, { folder: onM2, task: '', slot: null }, 'Hi', config);

  expect(pushed.find((w) => w.kind === 'create')).toMatchObject({ projectId: onM2 });
  expect(pushed.find((w) => w.kind === 'start')).toMatchObject({ input: config });
  expect(placed).toMatchObject([{ kind: 'task' }]);
  expect(boardsOf).toEqual([onM2]);
});

it('starts a new task with no account when the machine lists none', () => {
  const pushed: TaskWrite[] = [];
  const tasks = new TasksStore({
    writes: { pending: [], push: (w: TaskWrite) => pushed.push(w) },
    opened: { loadAll: () => [], save: () => undefined, remove: () => undefined },
  } as never);
  const deps = { tasks, slots: { place: () => undefined } } as never;

  startFromScreen(deps, { folder: newProjectId(), task: 'new', slot: null }, 'Hi', {
    model: 'fable',
    effort: 'max',
    account: null,
  });

  const start = pushed.find((w) => w.kind === 'start');
  expect(start).toMatchObject({ input: { model: 'fable', effort: 'max' } });
  expect(start).not.toHaveProperty('input.account');
});

it('lists an m2 folder’s accounts and starts the chat on the one picked there', async () => {
  const m2 = 'm2' as MachineId;
  const account = (name: string, active: boolean) => ({
    name,
    email: `${name}@m2.test`,
    plan: 'max',
    signedIn: true,
    active,
    login: null,
  });
  const fetch = vi.fn((path: string) => {
    const body =
      path === '/api/settings'
        ? { settings: { ...DEFAULT_SETTINGS, defaultAccount: 'hub' } }
        : path === '/api/accounts'
          ? {
              accounts: [
                { name: 'hub', label: 'hub', identity: null, signedIn: true, active: true },
              ],
            }
          : path === '/api/claude-accounts?machine=m2'
            ? { accounts: [account('a', false), account('work', true)] }
            : path.startsWith('/api/models')
              ? { models: [] }
              : { retention: [] };
    return Promise.resolve(
      new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } }),
    );
  });
  const settings = new SettingsStore(
    createHttpSettingsGateway(
      createHttpClient({ fetch: fetch as unknown as typeof globalThis.fetch }),
    ),
  );
  settings.setHeld([m2]);
  await settings.load();
  await settings.refreshAccounts(m2);

  // Here the hub's default; on m2 its own accounts, starting from its active one.
  expect(screenAccount(undefined, null, settings.of(null))).toBe('hub');
  const onM2 = settings.of(m2);
  expect(onM2.accounts.map((a) => a.name)).toEqual(['a', 'work']);
  expect(screenAccount(undefined, m2, onM2)).toBe('work');
  // A pick holds on its own machine only.
  const picked = { machine: m2, name: 'a' };
  expect(screenAccount(picked, m2, onM2)).toBe('a');
  expect(screenAccount(picked, null, settings.of(null))).toBe('hub');

  const enqueue = vi.fn<SaveQueue['enqueue']>();
  const chats = new ProjectChats({
    projectId: newProjectId(),
    queue: { enqueue } as unknown as SaveQueue,
    agents: { addLocal: vi.fn() } as unknown as AgentsStore,
  });
  const deps = {
    boards: { get: () => chats },
    agents: { send: () => undefined },
  } as never;
  startFromScreen(deps, { folder: newProjectId(), task: '', slot: null }, 'Hi', {
    model: 'opus',
    effort: 'high',
    account: screenAccount(picked, m2, onM2),
  });

  expect(enqueue.mock.calls[0]?.[0]).toMatchObject({
    kind: 'createAgent',
    input: { model: 'opus', effort: 'high', account: 'a' },
  });
});

it('keeps the chosen model, effort and account as text and ignores what does not parse', () => {
  const config = { model: 'sonnet', effort: 'medium' } as const;
  expect(parseChatConfig(serializeChatConfig(config))).toEqual(config);
  const picked = { ...config, account: { machine: 'm2' as MachineId, name: 'work' } };
  expect(parseChatConfig(serializeChatConfig(picked))).toEqual(picked);
  expect(parseChatConfig('')).toBeNull();
  expect(parseChatConfig('{"model":"sonnet","effort":"huge"}')).toBeNull();
  expect(parseChatConfig('not json')).toBeNull();
});

it('starts a new chat in the project on screen, else the last used in the group, else its first', () => {
  const [a, b, c, other] = [newProjectId(), newProjectId(), newProjectId(), newProjectId()];
  const group = [a, b, c];
  expect(newChatProject(c, [b], group)).toBe(c);
  // The newest project outside the group is skipped.
  expect(newChatProject(null, [other, b, a], group)).toBe(b);
  expect(newChatProject(null, [other], group)).toBe(a);
  expect(newChatProject(null, [], [])).toBeNull();
});
