import {
  apiPaths,
  BoardItemResponse,
  BoardSnapshotResponse,
  ListWorkspacesResponse,
  MetaResponse,
  WorkspaceResponse,
} from '@modelboard/shared';
import type { BoardItem, NoteItem, UpdateBoardItemPatch } from '@modelboard/shared';
import type { Note } from '../core/note.ts';
import type { BoardGateway } from '../ports/boardGateway.ts';
import { ApiError } from './httpClient.ts';
import type { HttpClient } from './httpClient.ts';

const toNote = ({ data, kind: _kind, z: _z, ...rest }: NoteItem): Note => ({ ...rest, ...data });

const expectNote = (item: BoardItem): Note => {
  if (item.kind !== 'note') {
    throw new ApiError('invalid_response', `Item ${item.id} is a ${item.kind}, not a note`);
  }
  return toNote(item);
};

export const createHttpBoardGateway = (http: HttpClient): BoardGateway => ({
  getMeta() {
    return http.get(apiPaths.meta(), MetaResponse);
  },
  async listWorkspaces() {
    return (await http.get(apiPaths.workspaces(), ListWorkspacesResponse)).workspaces;
  },
  async openWorkspace(input) {
    return (await http.post(apiPaths.workspaces(), input, WorkspaceResponse)).workspace;
  },
  async getSnapshot(workspaceId) {
    const { board, items } = await http.get(
      apiPaths.workspaceBoard(workspaceId),
      BoardSnapshotResponse,
    );
    return { board, notes: items.filter((i) => i.kind === 'note').map(toNote) };
  },
  async createNote(boardId, { text, color, ...placement }) {
    const data = { ...(text !== undefined && { text }), ...(color !== undefined && { color }) };
    const body = { ...placement, kind: 'note', data };
    return expectNote(
      (await http.post(apiPaths.boardItems(boardId), body, BoardItemResponse)).item,
    );
  },
  async updateNote(noteId, { text, color, ...geometry }) {
    const data = { ...(text !== undefined && { text }), ...(color !== undefined && { color }) };
    const body: UpdateBoardItemPatch = {
      ...geometry,
      ...(Object.keys(data).length > 0 && { data }),
    };
    return expectNote((await http.patch(apiPaths.item(noteId), body, BoardItemResponse)).item);
  },
  deleteNote(noteId) {
    return http.delete(apiPaths.item(noteId));
  },
});
