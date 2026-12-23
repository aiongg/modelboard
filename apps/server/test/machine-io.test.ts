import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newItemId, newMessageId, NOT_A_CARD } from '@modelboard/shared';
import type { BoardItem, FileContent, ListDirsResponse, ProjectId } from '@modelboard/shared';
import { afterEach, expect, it } from 'vitest';
import { startTwoBoards, until } from './two-boards.ts';
import type { TwoBoards } from './two-boards.ts';

let boards: TwoBoards | null = null;
afterEach(async () => {
  await boards?.close();
  boards = null;
});

/** A hub project, and a project of the machine that the machine holds too. */
const setup = async () => {
  const two = await startTwoBoards({ outboxRefreshMs: 50 });
  boards = two;
  const { hub, machine, machineId } = two;
  await machine.enterRunnerMode();
  await two.setMachineMode('runner');
  const mac = await two.newChat(hub);
  await hub.database.db
    .updateTable('projects')
    .set({ machine_id: machineId })
    .where('id', '=', mac.projectId)
    .execute();
  // The first turn writes the project on the machine.
  await two.runTurn(hub, mac.agentId, 'hello', 'hi', machine);
  const local = await two.newChat(hub);
  const folder = async (projectId: ProjectId) =>
    (await hub.repos.projects.findById(projectId))?.path ?? '';
  return { two, hub, machineId, mac, local, folder };
};

const content = (projectId: ProjectId, path: string) =>
  `/api/projects/${projectId}/files/content?path=${encodeURIComponent(path)}`;

it('reads a file of a machine project from the machine, and of a hub project from the hub', async () => {
  const { two, hub, mac, local, folder } = await setup();
  writeFileSync(join(await folder(mac.projectId), 'note.txt'), 'on the mac');
  writeFileSync(join(await folder(local.projectId), 'note.txt'), 'on the hub');

  const fromMac = await hub.call<FileContent>('GET', content(mac.projectId, 'note.txt'));
  const fromHub = await hub.call<FileContent>('GET', content(local.projectId, 'note.txt'));
  expect(fromMac).toMatchObject({ kind: 'text', text: 'on the mac' });
  expect(fromHub).toMatchObject({ kind: 'text', text: 'on the hub' });

  // With the link down the machine's file cannot be read, and the hub's still can.
  two.cutLink();
  await until('the link down', async () => !(await two.linkOnline()), 5_000);
  const offline = await fetch(`${hub.url()}${content(mac.projectId, 'note.txt')}`);
  expect(offline.status).toBe(503);
  expect(((await offline.json()) as { error: { code: string } }).error.code).toBe(
    'machine_unavailable',
  );
  await hub.call('GET', content(local.projectId, 'note.txt'));
});

it('lists a machine’s folders for the picker and refuses folders outside its home', async () => {
  const { hub, machineId, mac, folder } = await setup();
  const parent = join(await folder(mac.projectId), '..');
  mkdirSync(join(parent, 'picked'), { recursive: true });
  const listed = await hub.call<ListDirsResponse>(
    'GET',
    `/api/fs/dirs?machine=${machineId}&path=${encodeURIComponent(parent)}`,
  );
  expect(listed.entries.map((e) => e.name)).toContain('picked');
  const outside = await fetch(`${hub.url()}/api/fs/dirs?machine=${machineId}&path=/etc`);
  expect(outside.status).toBe(403);
});

it('sandboxes an SVG that a machine sends and stores an upload on the machine', async () => {
  const { hub, mac, folder } = await setup();
  const dir = await folder(mac.projectId);
  writeFileSync(join(dir, 'x.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
  const raw = await fetch(`${hub.url()}/api/projects/${mac.projectId}/files/raw?path=x.svg`);
  expect(raw.status).toBe(200);
  expect(raw.headers.get('content-security-policy')).toContain('sandbox');
  expect(raw.headers.get('content-disposition')).toBe('attachment');
  expect(raw.headers.get('x-content-type-options')).toBe('nosniff');

  const upload = await fetch(
    `${hub.url()}/api/projects/${mac.projectId}/uploads/${crypto.randomUUID()}?name=a.txt`,
    {
      method: 'PUT',
      headers: { 'content-type': 'application/octet-stream' },
      body: 'uploaded',
    },
  );
  expect(upload.status).toBe(200);
  const { path } = (await upload.json()) as { path: string };
  expect(readFileSync(join(dir, path), 'utf8')).toBe('uploaded');
});

it('gives a machine’s agent the image and the large mockup attached to a message', async () => {
  const { two, hub, mac, folder } = await setup();
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  writeFileSync(join(await folder(mac.projectId), 'shot.png'), png);
  const board = await hub.database.db
    .selectFrom('boards')
    .select('id')
    .where('project_id', '=', mac.projectId)
    .executeTakeFirstOrThrow();
  const at = new Date().toISOString();
  const base = {
    boardId: board.id,
    ...{ x: 0, y: 0, width: 288, height: 384, z: 1 },
    ...NOT_A_CARD,
    ...{ createdAt: at, updatedAt: at },
  };
  const html = `<p>${'x'.repeat(400_000)}</p>`;
  const items = [
    { ...base, id: newItemId(), kind: 'file', data: { path: 'shot.png' } },
    { ...base, id: newItemId(), kind: 'mockup', data: { title: 'Big', html } },
  ] as unknown as BoardItem[];
  for (const item of items) await hub.repos.items.insert(item);

  await hub.call(
    'POST',
    `/api/agents/${mac.agentId}/messages`,
    {
      messageId: newMessageId(),
      text: 'look at this',
      attachments: items.map(({ id }) => ({ itemId: id })),
    },
    202,
  );
  const prompt = await until('the machine’s model to get the message', () =>
    two.machine.runtime.sessions
      .flatMap((s) => s.prompts.flatMap((p) => p.messages))
      .find((m) => JSON.stringify(m).includes('look at this')),
  );
  expect(prompt).toContainEqual({
    type: 'image',
    mediaType: 'image/png',
    data: png.toString('base64'),
  });
  expect(JSON.stringify(prompt)).toContain('x'.repeat(400_000));
});

it('keeps the remotes of a machine project from the last link-up', async () => {
  const { hub, mac, two } = await setup();
  await hub.repos.projects.setRemotes(mac.projectId, ['github.com/o/r']);
  const { projects } = await hub.call<{ projects: { id: string; remotes: string[] }[] }>(
    'GET',
    '/api/projects',
  );
  expect(projects.find((p) => p.id === mac.projectId)?.remotes).toEqual(['github.com/o/r']);
  two.cutLink();
  await until('the link down', async () => !(await two.linkOnline()), 5_000);
  // Listings do not wait on the link.
  const again = await hub.call<{ projects: { id: string; remotes: string[] }[] }>(
    'GET',
    '/api/projects',
  );
  expect(again.projects.find((p) => p.id === mac.projectId)?.remotes).toEqual(['github.com/o/r']);
});
