export interface BoardsTable {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface NotesTable {
  id: string;
  board_id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  color: string;
  created_at: string;
  updated_at: string;
}

export interface Database {
  boards: BoardsTable;
  notes: NotesTable;
}
