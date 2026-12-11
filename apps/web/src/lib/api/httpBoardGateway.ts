import {
  apiPaths,
  BoardResponse,
  BoardSnapshotResponse,
  ListBoardsResponse,
  NoteResponse,
} from '@modelboard/shared';
import type { BoardGateway } from '../ports/boardGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpBoardGateway = (http: HttpClient): BoardGateway => ({
  async listBoards() {
    return (await http.get(apiPaths.boards(), ListBoardsResponse)).boards;
  },
  async createBoard(input) {
    return (await http.post(apiPaths.boards(), input, BoardResponse)).board;
  },
  getSnapshot(boardId) {
    return http.get(apiPaths.board(boardId), BoardSnapshotResponse);
  },
  async createNote(boardId, input) {
    return (await http.post(apiPaths.boardNotes(boardId), input, NoteResponse)).note;
  },
  async updateNote(noteId, patch) {
    return (await http.patch(apiPaths.note(noteId), patch, NoteResponse)).note;
  },
  deleteNote(noteId) {
    return http.delete(apiPaths.note(noteId));
  },
});
