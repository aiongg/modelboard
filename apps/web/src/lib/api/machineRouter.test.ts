import {
  NOTE_DEFAULT_DATA,
  type AgentId,
  type AskId,
  type BoardId,
  type ItemId,
  type MachineId,
  type MessageId,
  type Project,
  type ProjectId,
  type TaskEventId,
  type TaskId,
  type Timestamp,
} from '@modelboard/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import { SaveQueue, type SaveOp } from '../sync/saveQueue.ts';
import { createHttpBoardGateway } from './httpBoardGateway.ts';
import { createHttpClient } from './httpClient.ts';
import { createHttpFileGateway } from './httpFileGateway.ts';
import { createHttpProjectGateway } from './httpProjectGateway.ts';
import { createHttpSearchGateway } from './httpSearchGateway.ts';
import { createHttpTaskGateway } from './httpTaskGateway.ts';
import { MachineRouter } from './machineRouter.ts';

const memory = <T>(): KeyedStorage<T> => {
  const records = new Map<string, T>();
  return {
    loadAll: () => [...records],
    save: (key, value) => void records.set(key, value),
    remove: (key) => void records.delete(key),
  };
};

const mac = 'mac' as MachineId;
const now = '2026-12-11T10:00:00.000Z';
const projectId = crypto.randomUUID() as ProjectId;
const boardId = crypto.randomUUID() as BoardId;
const itemId = crypto.randomUUID() as ItemId;
const project = {
  id: projectId,
  path: '/Users/me/code',
  open: true,
  tabIndex: 0,
  createdAt: now,
  lastOpenedAt: now,
} as Project;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** This instance and a machine `mac` behind it, which answers only while `online`. */
const server = () => {
  const state = { online: true, requests: [] as string[], hits: [] as unknown[] };
  const fetch = vi.fn((path: string, init?: RequestInit) => {
    state.requests.push(`${init?.method ?? 'GET'} ${path}`);
    if (path.startsWith('/api/machines/mac/') && !state.online) {
      return Promise.resolve(
        json(503, { error: { code: 'machine_unavailable', message: 'mac is offline' } }),
      );
    }
    const rest = path.replace(/^\/api\/machines\/mac/, '/api');
    if (rest.startsWith('/api/search')) return Promise.resolve(json(200, { hits: state.hits }));
    if (rest === '/api/projects') return Promise.resolve(json(200, { projects: [project] }));
    if (rest === `/api/projects/${projectId}/board`) {
      const board = { id: boardId, projectId, createdAt: now, updatedAt: now };
      return Promise.resolve(json(200, { board, items: [], agents: [] }));
    }
    const item = {
      id: itemId,
      boardId,
      kind: 'note',
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      z: 1,
      createdAt: now,
      updatedAt: now,
      data: NOTE_DEFAULT_DATA,
    };
    return Promise.resolve(json(200, { item }));
  });
  return { state, fetch: fetch as unknown as typeof globalThis.fetch };
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it('sends requests about a machine’s project there, also after a reload while it is offline', async () => {
  const { state, fetch } = server();
  const ids = memory<MachineId>();
  const journal = memory<SaveOp[]>();
  const router = new MachineRouter(ids);
  const reachable: boolean[] = [];
  router.onReachable((_, up) => reachable.push(up));
  const http = createHttpClient({ fetch, router });

  // Without a machine every path stays as it was.
  await createHttpProjectGateway(http, router).listProjects();
  expect(state.requests).toEqual(['GET /api/projects']);

  await createHttpProjectGateway(http, router).listProjects(mac);
  await createHttpBoardGateway(http, router).getSnapshot(projectId);
  expect(state.requests.slice(1)).toEqual([
    'GET /api/machines/mac/projects',
    `GET /api/machines/mac/projects/${projectId}/board`,
  ]);
  expect(createHttpFileGateway(http, { routes: router }).rawUrl(projectId, 'a.png')).toBe(
    `/api/machines/mac/projects/${projectId}/files/raw?path=a.png`,
  );

  // A note is saved; then the machine goes offline, and its edit and a second note wait.
  const queue = new SaveQueue({ gateway: createHttpBoardGateway(http, router), journal });
  const note = (id: ItemId): SaveOp => ({
    kind: 'createItem',
    itemId: id,
    boardId,
    input: { id, kind: 'note', x: 0, y: 0 },
  });
  queue.enqueue(note(itemId));
  await vi.advanceTimersByTimeAsync(0);
  state.online = false;
  const secondId = crypto.randomUUID() as ItemId;
  queue.enqueue({ kind: 'updateItem', itemId, patch: { x: 40 } });
  queue.enqueue(note(secondId));
  await vi.advanceTimersByTimeAsync(0);
  expect(reachable.at(-1)).toBe(false);
  expect(queue.status.pending).toBe(2);
  queue.dispose();

  // A reload: everything is rebuilt from storage, and the machine is back.
  state.online = true;
  state.requests.length = 0;
  const reloaded = new MachineRouter(ids);
  // Known before any request for it succeeded, so its later edits find the machine too.
  expect(reloaded.machineOf(secondId)).toBe(mac);
  const after = new SaveQueue({
    gateway: createHttpBoardGateway(createHttpClient({ fetch, router: reloaded }), reloaded),
    journal,
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(state.requests.sort()).toEqual([
    `PATCH /api/machines/mac/items/${itemId}`,
    `POST /api/machines/mac/boards/${boardId}/items`,
  ]);
  expect(after.status.pending).toBe(0);
  after.dispose();
});

it('sends every request about a machine’s task there, also after a reload', async () => {
  const { state, fetch } = server();
  const ids = memory<MachineId>();
  const router = new MachineRouter(ids);
  router.assign(mac, [projectId]);
  const taskId = crypto.randomUUID() as TaskId;
  const chatId = crypto.randomUUID() as AgentId;
  const tasks = createHttpTaskGateway(createHttpClient({ fetch, router }), router);
  // The fake answers only what the board needs; a request counts once it has left.
  const sent = (call: Promise<unknown>) => call.catch(() => undefined);

  // "Make a task" on a chat: the new task goes to the chat's machine, and so does the adopt.
  await sent(tasks.createTask(projectId, { id: taskId, title: 'From a chat' }));
  router.assign(mac, [chatId]);

  // A reload: only what storage kept says where the task lives.
  const reloaded = new MachineRouter(ids);
  const after = createHttpTaskGateway(createHttpClient({ fetch, router: reloaded }), reloaded);
  const sessionId = crypto.randomUUID() as AgentId;
  await sent(after.adopt(taskId, chatId));
  await sent(after.getTask(taskId));
  await sent(after.markSeen(taskId));
  await sent(
    after.startSession(taskId, { sessionId, messageId: crypto.randomUUID() as MessageId }),
  );
  await sent(after.changeBrief(taskId, crypto.randomUUID() as TaskEventId, 'Brief'));
  await sent(after.closeTask(taskId, { outcome: 'done', summary: 'Done', evidence: [] }));
  await sent(after.closeChat(chatId, now as Timestamp));

  // A task no listing brought yet, opened from a search hit.
  const found = crypto.randomUUID() as TaskId;
  const askId = crypto.randomUUID() as AskId;
  state.hits = [{ kind: 'task', id: found, projectId, title: 'Found', snippet: '' }];
  await createHttpSearchGateway(createHttpClient({ fetch, router: reloaded }), reloaded).search(
    mac,
    'found',
    undefined,
  );
  reloaded.assign(mac, [askId]);
  await sent(after.getTask(found));
  await sent(after.answerAsk(askId, { optionId: null, text: 'yes' }));

  expect(state.requests.filter((r) => !r.includes('/search'))).toEqual([
    `POST /api/machines/mac/projects/${projectId}/tasks`,
    `POST /api/machines/mac/tasks/${taskId}/adopt`,
    `GET /api/machines/mac/tasks/${taskId}`,
    `POST /api/machines/mac/tasks/${taskId}/seen`,
    `POST /api/machines/mac/tasks/${taskId}/sessions`,
    `PUT /api/machines/mac/tasks/${taskId}/brief`,
    `POST /api/machines/mac/tasks/${taskId}/close`,
    `POST /api/machines/mac/agents/${chatId}/close`,
    `GET /api/machines/mac/tasks/${found}`,
    `POST /api/machines/mac/asks/${askId}/answer`,
  ]);
});
