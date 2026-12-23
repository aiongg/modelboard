import type { Generated } from 'kysely';

/**
 * The same on SQLite and PostgreSQL: booleans are 0/1 integers, timestamps ISO text, JSON columns
 * text. Numbers come back as numbers on both (see `database.ts`).
 */
export interface ProjectsTable {
  id: string;
  path: string;
  open: number;
  tab_index: number | null;
  created_at: string;
  last_opened_at: string;
  /** Null only before the project is written by this release; see migration 0012. */
  key: string | null;
  color: string | null;
  /** See migration 0025. */
  palette_color: Generated<string | null>;
  /** The number the project's next task takes. */
  next_task_number: Generated<number>;
  /** See migration 0019. */
  next_subtask_number: Generated<number>;
  /** See migration 0023. */
  machine_id: Generated<string | null>;
  numbering_project_id: Generated<string | null>;
  /** JSON array of strings. */
  remotes: Generated<string | null>;
  /** See migration 0030. */
  deleted_at: Generated<string | null>;
}

export interface BoardsTable {
  id: string;
  project_id: string;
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
  /** Left from agent windows, a kind no longer kept; nothing writes it. */
  agent_id: Generated<string | null>;
  task_id: string | null;
  pinned: Generated<number>;
  source_session_id: string | null;
  supersedes_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentsTable {
  id: string;
  project_id: string;
  title: string;
  model: string;
  effort: string;
  account: string | null;
  parent_agent_id: string | null;
  claude_session_id: string | null;
  status: string;
  last_activity_at: string | null;
  turn_started_at: string | null;
  /** See migration 0021. */
  background_jobs: Generated<number>;
  /** See migration 0026. */
  background_tasks: string | null;
  /** See migration 0041. */
  waiting_prompts: Generated<number>;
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
  task_id: string | null;
  role: string | null;
  /** See migration 0016. */
  closed_at: string | null;
  /** See migration 0022. */
  forked_from: string | null;
  /** See migration 0032. */
  rewinds: string | null;
  /** See migration 0034; read by workers on earlier releases only. */
  handoff_to: string | null;
  /** See migration 0035. */
  fresh_start: string | null;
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

export interface PushSubscriptionsTable {
  endpoint: string;
  p256dh: string;
  auth: string;
  created_at: string;
}

export interface SecretsTable {
  id: string;
  project_id: string | null;
  name: string;
  kind: string;
  /** The cipher's envelope. */
  value: string;
  key_id: string;
  created_at: string;
  updated_at: string;
}

export interface McpServersTable {
  id: string;
  /** JSON `McpScope`; see migration 0031. */
  scope: string;
  name: string;
  transport: string;
  command: string | null;
  /** JSON array of strings. */
  args: string;
  url: string | null;
  /** JSON object of literal or `{ secret }` values. */
  env: string;
  headers: string;
  auth: string;
  oauth_secret_id: string | null;
  /** 0 or 1. */
  enabled: number;
  created_at: string;
  updated_at: string;
}

export interface McpServerStatusTable {
  server_id: string;
  /** `connected` or `error`. */
  state: string;
  message: string | null;
  checked_at: string;
}

export interface TasksTable {
  id: string;
  project_id: string;
  number: number;
  /** See migration 0019; null for tasks workers on earlier releases created. */
  path: string | null;
  next_child_number: Generated<number>;
  parent_id: string | null;
  requester_id: string | null;
  rank: number;
  title: string;
  state: string;
  lifecycle: string;
  start_when_ready: number;
  /** See migration 0040. */
  session_model: string | null;
  session_effort: string | null;
  owner_review: number;
  priority: string | null;
  starred: number;
  created_by: string;
  /** JSON arrays of strings. */
  aliases: string;
  labels: string;
  /** JSON object. */
  plugin_data: string;
  closed_by: string | null;
  closed_at: string | null;
  close_summary: string | null;
  /** JSON array of item ids. */
  close_evidence: string;
  /** JSON: `TaskReview`, `TaskTurn`, `TaskStall`. */
  review: string | null;
  last_turn: string | null;
  stall: string | null;
  seen_at: string | null;
  /** See migration 0017. */
  merged_into: string | null;
  created_at: string;
  updated_at: string;
}

/** What search matches; written by the repositories with the rows it mirrors (migration 0013). */
export interface SearchDocsTable {
  kind: string;
  id: string;
  project_id: string;
  /** The task a hit opens; null for chats. */
  task_id: string | null;
  title: string;
  body: Generated<string>;
  /** Text around a card, such as the message that posted it; kept when the card is rewritten. */
  context: Generated<string>;
}

export interface TaskDependenciesTable {
  task_id: string;
  depends_on_id: string;
  created_at: string;
}

export interface AsksTable {
  id: string;
  task_id: string;
  session_id: string | null;
  kind: string;
  text: string;
  /** JSON array of `AskOption`. */
  options: string;
  default_option_id: string | null;
  blocking: number;
  while_waiting: string | null;
  audience: string;
  /** JSON: `AskAnswer`, `AskEscalation`. */
  answer: string | null;
  answered_by: string | null;
  answered_at: string | null;
  escalation: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskEventsTable {
  id: string;
  task_id: string;
  at: string;
  actor: string;
  type: string;
  /** JSON object. */
  payload: string;
}

/** A task's catch-up and its refresh cursor; see migration 0019. */
export interface TaskCatchupsTable {
  task_id: string;
  text: string;
  updated_at: string | null;
  updated_by: string | null;
  /** JSON object. */
  covers: string;
  refresh_started_at: string | null;
  refresh_error: string | null;
}

/** The owner's board: one row per filled slot. */
export interface BoardSlotsTable {
  slot_index: number;
  /** task | chat */
  kind: string;
  ref_id: string;
  /** Null: this instance. */
  machine_id: string | null;
  /** ISO time it was last pinned or moved; null when a release without it wrote the row. */
  pinned_at: string | null;
}

/** A folder of the owner's projects; a deleted one stays as a tombstone. */
export interface ProjectFoldersTable {
  id: string;
  name: string;
  parent_id: string | null;
  position: number;
  deleted: number;
  created_at: string;
  updated_at: string;
}

/** Where a project sits; the project may belong to a paired machine, so no foreign key. */
export interface ProjectFolderEntriesTable {
  project_id: string;
  folder_id: string | null;
  position: number;
  updated_at: string;
}

/** A machine's captured writes, in commit order; see migration 0023. */
export interface OutboxTable {
  seq: Generated<number>;
  id: string;
  /** The table written. */
  tbl: string;
  op: string;
  /** The written row's key. */
  key: string;
  /** JSON of the whole row after the write; for a delete, the old row's id and agent. */
  row: string | null;
  /** The count of migrations the writer had run. */
  schema: number;
  at: string;
}

/** On the hub: the last outbox seq applied from each machine. */
export interface MachineOutboxTable {
  machine_id: string;
  applied_seq: number;
}

/** `HandoffGuardState` as JSON; see migration 0042. */
export interface HandoffGuardsTable {
  agent_id: string;
  /** 0 or 1. */
  settled: number;
  state: string;
}

/** Messages waiting for the chat that continues the agent's; `input` is JSON. */
export interface HeldMessagesTable {
  id: string;
  agent_id: string;
  position: number;
  input: string;
  created_at: string;
}

export interface Database {
  projects: ProjectsTable;
  boards: BoardsTable;
  board_items: BoardItemsTable;
  agents: AgentsTable;
  agent_entries: AgentEntriesTable;
  agent_sessions: AgentSessionsTable;
  agent_marks: AgentMarksTable;
  settings: SettingsTable;
  github_summaries: GithubSummariesTable;
  push_subscriptions: PushSubscriptionsTable;
  secrets: SecretsTable;
  mcp_servers: McpServersTable;
  mcp_server_status: McpServerStatusTable;
  tasks: TasksTable;
  task_dependencies: TaskDependenciesTable;
  asks: AsksTable;
  task_events: TaskEventsTable;
  task_catchups: TaskCatchupsTable;
  board_slots: BoardSlotsTable;
  project_folders: ProjectFoldersTable;
  project_folder_entries: ProjectFolderEntriesTable;
  search_docs: SearchDocsTable;
  outbox: OutboxTable;
  machine_outbox: MachineOutboxTable;
  handoff_guards: HandoffGuardsTable;
  held_messages: HeldMessagesTable;
}
