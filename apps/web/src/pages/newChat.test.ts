import { newAgentId, newProjectId, newTaskId } from '@modelboard/shared';
import { expect, it } from 'vitest';
import type { TaskWrite } from '../lib/core/taskWrites.ts';
import { TasksStore } from '../lib/state/tasksStore.svelte.ts';
import { parseRoute } from '../lib/routing/routes.ts';
import {
  openItemProject,
  parseChatConfig,
  saveTodo,
  serializeChatConfig,
  startFromScreen,
} from './newChat.ts';

it('saves a draft as a top-level to-do with the text as its brief and starts no session', () => {
  const pushed: TaskWrite[] = [];
  const tasks = new TasksStore({
    writes: { pending: [], push: (w: TaskWrite) => pushed.push(w) },
    machineOf: () => null,
    opened: { loadAll: () => [], save: () => undefined, remove: () => undefined },
  } as never);
  const folder = newProjectId();
  const placed: unknown[] = [];
  const deps = {
    projects: { folderFor: () => folder, machineOf: () => null },
    tasks,
    slots: { place: (ref: unknown, index: number) => placed.push([ref, index]) },
  } as never;
  const text = '\nFix the login timeout\n\nIt logs out after a minute on phones.';

  const id = saveTodo(deps, newProjectId(), text, 3);

  expect(pushed).toHaveLength(1);
  expect(pushed[0]).toMatchObject({
    kind: 'create',
    projectId: folder,
    input: { id, title: 'Fix the login timeout', brief: text },
  });
  expect(pushed[0]).not.toHaveProperty('input.parentId');
  expect(placed).toEqual([[{ kind: 'task', id, machine: null }, 3]]);
});

it('defaults a new chat to the project of the task or chat on screen', () => {
  const taskProject = newProjectId();
  const chatProject = newProjectId();
  const open = { taskProject: () => taskProject, agentProject: () => chatProject };

  expect(openItemProject(parseRoute(`/t/${newTaskId()}`), open)).toBe(taskProject);
  expect(openItemProject(parseRoute(`/c/${newAgentId()}`), open)).toBe(chatProject);
  expect(openItemProject(parseRoute('/'), open)).toBeNull();
});

it('starts a new task with the model and effort chosen on the screen', () => {
  const pushed: TaskWrite[] = [];
  const tasks = new TasksStore({
    writes: { pending: [], push: (w: TaskWrite) => pushed.push(w) },
    machineOf: () => null,
    opened: { loadAll: () => [], save: () => undefined, remove: () => undefined },
  } as never);
  const deps = {
    projects: { folderFor: (id: unknown) => id, machineOf: () => null },
    tasks,
    slots: { place: () => undefined },
  } as never;
  const config = { model: 'fable', effort: 'max' } as const;

  startFromScreen(deps, { projectId: newProjectId(), task: 'new', slot: null }, 'Hi', config);

  expect(pushed.find((w) => w.kind === 'start')).toMatchObject({ input: config });
});

it('starts a chat with the model and effort chosen on the screen', () => {
  let defaults: unknown;
  const deps = {
    projects: { folderFor: (id: unknown) => id, machineOf: () => null },
    settings: {
      of: () => ({
        settings: { defaultModel: 'opus', defaultEffort: 'high', defaultAccount: 'a' },
      }),
    },
    boards: {
      get: () => ({
        createChat: (d: unknown) => {
          defaults = d;
          return newAgentId();
        },
      }),
    },
    agents: { send: () => undefined },
  } as never;

  startFromScreen(deps, { projectId: newProjectId(), task: '', slot: null }, 'Hi', {
    model: 'haiku',
    effort: 'low',
  });

  expect(defaults).toEqual({ defaultModel: 'haiku', defaultEffort: 'low', defaultAccount: 'a' });
});

it('keeps the chosen model and effort as text and ignores what does not parse', () => {
  const config = { model: 'sonnet', effort: 'medium' } as const;
  expect(parseChatConfig(serializeChatConfig(config))).toEqual(config);
  expect(parseChatConfig('')).toBeNull();
  expect(parseChatConfig('{"model":"sonnet","effort":"huge"}')).toBeNull();
  expect(parseChatConfig('not json')).toBeNull();
});
