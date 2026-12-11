import { Note } from '@modelboard/shared';
import type { BoardId, NoteId } from '@modelboard/shared';
import type { Kysely, Selectable } from 'kysely';
import type { NoteRepository } from '../../domain/ports.ts';
import type { Database, NotesTable } from '../db/schema.ts';

const toEntity = (row: Selectable<NotesTable>): Note =>
  Note.parse({
    id: row.id,
    boardId: row.board_id,
    x: row.x,
    y: row.y,
    width: row.width,
    height: row.height,
    text: row.text,
    color: row.color,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });

const toRow = (note: Note): NotesTable => ({
  id: note.id,
  board_id: note.boardId,
  x: note.x,
  y: note.y,
  width: note.width,
  height: note.height,
  text: note.text,
  color: note.color,
  created_at: note.createdAt,
  updated_at: note.updatedAt,
});

export class KyselyNoteRepository implements NoteRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async listByBoard(boardId: BoardId): Promise<Note[]> {
    const rows = await this.db
      .selectFrom('notes')
      .selectAll()
      .where('board_id', '=', boardId)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    return rows.map(toEntity);
  }

  async findById(id: NoteId): Promise<Note | undefined> {
    const row = await this.db
      .selectFrom('notes')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row && toEntity(row);
  }

  async insert(note: Note): Promise<void> {
    await this.db.insertInto('notes').values(toRow(note)).execute();
  }

  async update(note: Note): Promise<void> {
    const row = toRow(note);
    await this.db
      .updateTable('notes')
      .set({
        x: row.x,
        y: row.y,
        width: row.width,
        height: row.height,
        text: row.text,
        color: row.color,
        updated_at: row.updated_at,
      })
      .where('id', '=', row.id)
      .execute();
  }

  async delete(id: NoteId): Promise<void> {
    await this.db.deleteFrom('notes').where('id', '=', id).execute();
  }
}
