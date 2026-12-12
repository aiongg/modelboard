/**
 * The same on SQLite and PostgreSQL: booleans are 0/1 integers, timestamps ISO text, JSON columns
 * text. Numbers come back as numbers on both (see `database.ts`).
 */
export interface WorkspacesTable {
  id: string;
  path: string;
  open: number;
  tab_index: number | null;
  created_at: string;
  last_opened_at: string;
}

export interface BoardsTable {
  id: string;
  workspace_id: string;
  created_at: string;
  updated_at: string;
}

export interface BoardItemsTable {
  id: string;
  board_id: string;
  kind: string;
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
  /** JSON, validated by the kind's schema. */
  data: string;
  /** The agent of an agent window, unique; null for other kinds. */
  agent_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentsTable {
  id: string;
  workspace_id: string;
  title: string;
  model: string;
  effort: string;
  account: string | null;
  parent_agent_id: string | null;
  claude_session_id: string | null;
  status: string;
  last_activity_at: string | null;
  turn_started_at: string | null;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number;
  context_used_tokens: number | null;
  context_max_tokens: number | null;
  handoff_turn_started_at: string | null;
  handoff_after_activity_at: string | null;
  /** See migration 0007. */
  handoff_manual_turn_started_at: string | null;
  /** See migration 0008. */
  pending_pickup: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentEntriesTable {
  id: string;
  agent_id: string;
  seq: number;
  kind: string;
  /** JSON of the kind-specific fields. */
  data: string;
  created_at: string;
}

export interface AgentSessionsTable {
  agent_id: string;
  /** 1-based, in the order the agent's sessions began. */
  ordinal: number;
  claude_session_id: string;
  /** Claude config dir the session file lives under; null until known. */
  config_dir: string | null;
  created_at: string;
}

export interface AgentMarksTable {
  /** The entry id. */
  id: string;
  agent_id: string;
  /** Write order. */
  seq: number;
  /** user_message | permission_request | turn_result | notice */
  kind: string;
  session_ordinal: number | null;
  /** The entry this mark follows. */
  after_entry_id: string | null;
  claude_uuid: string | null;
  block_index: number | null;
  /** JSON of the kind-specific fields. */
  data: string;
  created_at: string;
}

export interface SettingsTable {
  key: string;
  /** JSON value. */
  value: string;
}

export interface GithubSummariesTable {
  /** Lowercase `owner/name`. */
  repo: string;
  number: number;
  content_key: string;
  text: string;
  model: string;
  created_at: string;
}

export interface Database {
  workspaces: WorkspacesTable;
  boards: BoardsTable;
  board_items: BoardItemsTable;
  agents: AgentsTable;
  agent_entries: AgentEntriesTable;
  agent_sessions: AgentSessionsTable;
  agent_marks: AgentMarksTable;
  settings: SettingsTable;
  github_summaries: GithubSummariesTable;
}
