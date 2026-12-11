import {
  NOTE_DEFAULT_DATA,
  type BoardId,
  type ItemId,
  type MachineId,
  type Workspace,
  type WorkspaceId,
} from '@modelboard/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import { SaveQueue, type SaveOp } from '../sync/saveQueue.ts';
import { createHttpBoardGateway } from './httpBoardGateway.ts';
import { createHttpClient } from './httpClient.ts';
import { createHttpFileGateway } from './httpFileGateway.ts';
import { createHttpWorkspaceGateway } from './httpWorkspaceGateway.ts';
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
const workspaceId = crypto.randomUUID() as WorkspaceId;
const boardId = crypto.randomUUID() as BoardId;
const itemId = crypto.randomUUID() as ItemId;
const workspace = {
  id: workspaceId,
  path: '/Users/me/code',
  open: true,
  tabIndex: 0,
  createdAt: now,
  lastOpenedAt: now,
} as Workspace;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** This instance and a machine `mac` behind it, which answers only while `online`. */
const server = () => {
  const state = { online: true, requests: [] as string[] };
  const fetch = vi.fn((path: string, init?: RequestInit) => {
    state.requests.push(`${init?.method ?? 'GET'} ${path}`);
    if (path.startsWith('/api/machines/mac/') && !state.online) {
      return Promise.resolve(
        json(503, { error: { code: 'machine_unavailable', message: 'mac is offline' } }),
      );
    }
    const rest = path.replace(/^\/api\/machines\/mac/, '/api');
    if (rest === '/api/workspaces') return Promise.resolve(json(200, { workspaces: [workspace] }));
    if (rest === `/api/workspaces/${workspaceId}/board`) {
      const board = { id: boardId, workspaceId, createdAt: now, updatedAt: now };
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

it('sends requests about a machine’s workspace there, also after a reload while it is offline', async () => {
  const { state, fetch } = server();
  const ids = memory<MachineId>();
  const journal = memory<SaveOp[]>();
  const router = new MachineRouter(ids);
  const reachable: boolean[] = [];
  router.onReachable((_, up) => reachable.push(up));
  const http = createHttpClient({ fetch, router });

  // Without a machine every path stays as it was.
  await createHttpWorkspaceGateway(http, router).listWorkspaces();
  expect(state.requests).toEqual(['GET /api/workspaces']);

  await createHttpWorkspaceGateway(http, router).listWorkspaces(mac);
  await createHttpBoardGateway(http, router).getSnapshot(workspaceId);
  expect(state.requests.slice(1)).toEqual([
    'GET /api/machines/mac/workspaces',
    `GET /api/machines/mac/workspaces/${workspaceId}/board`,
  ]);
  expect(createHttpFileGateway(http, { routes: router }).rawUrl(workspaceId, 'a.png')).toBe(
    `/api/machines/mac/workspaces/${workspaceId}/files/raw?path=a.png`,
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
