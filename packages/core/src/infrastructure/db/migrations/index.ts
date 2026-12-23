import type { Migration } from 'kysely/migration';
import * as initial from './0001_initial.ts';
import * as workspacesAgents from './0002_workspaces_agents.ts';
import * as windowAgentId from './0003_window_agent_id.ts';
import * as agentTurnStarted from './0004_agent_turn_started.ts';
import * as agentHandoff from './0005_agent_handoff.ts';
import * as transcriptMarks from './0006_transcript_marks.ts';
import * as agentHandoffManual from './0007_agent_handoff_manual.ts';
import * as agentPendingPickup from './0008_agent_pending_pickup.ts';
import * as agentsParentAgentId from './0009_agents_parent_agent_id.ts';
import * as githubSummaries from './0010_github_summaries.ts';
import * as projects from './0011_projects.ts';
import * as tasks from './0012_tasks.ts';
import * as importTasks from './0013_import_tasks.ts';
import * as pushSubscriptions from './0014_push_subscriptions.ts';
import * as search from './0015_search.ts';
import * as closeWindowlessChats from './0016_close_windowless_chats.ts';
import * as taskMergedInto from './0017_task_merged_into.ts';
import * as taskChats from './0018_task_chats.ts';
import * as taskPaths from './0019_task_paths.ts';
import * as taskCatchups from './0020_task_catchups.ts';
import * as agentBackgroundJobs from './0021_agent_background_jobs.ts';
import * as agentForkedFrom from './0022_agent_forked_from.ts';
import * as machineReplicas from './0023_machine_replicas.ts';
import * as projectPaths from './0024_project_paths.ts';
import * as projectPaletteColor from './0025_project_palette_color.ts';
import * as agentBackgroundTasks from './0026_agent_background_tasks.ts';
import * as secrets from './0027_secrets.ts';
import * as mcpServers from './0028_mcp_servers.ts';
import * as mcpServerStatus from './0029_mcp_server_status.ts';
import * as projectDeleted from './0030_project_deleted.ts';
import * as mcpServerScope from './0031_mcp_server_scope.ts';
import * as agentHandoffTo from './0034_agent_handoff_to.ts';
import * as agentRewinds from './0032_agent_rewinds.ts';
import * as projectFolders from './0033_project_folders.ts';
import * as agentFreshStart from './0035_agent_fresh_start.ts';
import * as pickupTaskSessions from './0036_pickup_task_sessions.ts';
import * as dropLimitNotes from './0037_drop_limit_notes.ts';
import * as defaultTaskTitles from './0038_default_task_titles.ts';
import * as boardSlotPinnedAt from './0039_board_slot_pinned_at.ts';
import * as taskSessionConfig from './0040_task_session_config.ts';
import * as agentWaitingPrompts from './0041_agent_waiting_prompts.ts';
import * as handoffGuards from './0042_handoff_guards.ts';

/**
 * SQLite's migrations. Static record: the production build is bundled, so migrations cannot be read
 * from disk. A migration Kysely's schema builder writes the same on both engines is registered in
 * `../migrations-postgres` too, under the same name.
 */
export const migrations: Record<string, Migration> = {
  '0001_initial': initial,
  '0002_workspaces_agents': workspacesAgents,
  '0003_window_agent_id': windowAgentId,
  '0004_agent_turn_started': agentTurnStarted,
  '0005_agent_handoff': agentHandoff,
  '0006_transcript_marks': transcriptMarks,
  '0007_agent_handoff_manual': agentHandoffManual,
  '0008_agent_pending_pickup': agentPendingPickup,
  '0009_agents_parent_agent_id': agentsParentAgentId,
  '0010_github_summaries': githubSummaries,
  '0011_projects': projects,
  '0012_tasks': tasks,
  '0013_import_tasks': importTasks,
  '0014_push_subscriptions': pushSubscriptions,
  '0015_search': search,
  '0016_close_windowless_chats': closeWindowlessChats,
  '0017_task_merged_into': taskMergedInto,
  '0018_task_chats': taskChats,
  '0019_task_paths': taskPaths,
  '0020_task_catchups': taskCatchups,
  '0021_agent_background_jobs': agentBackgroundJobs,
  '0022_agent_forked_from': agentForkedFrom,
  '0023_machine_replicas': machineReplicas,
  '0024_project_paths': projectPaths,
  '0025_project_palette_color': projectPaletteColor,
  '0026_agent_background_tasks': agentBackgroundTasks,
  '0027_secrets': secrets,
  '0028_mcp_servers': mcpServers,
  '0029_mcp_server_status': mcpServerStatus,
  '0030_project_deleted': projectDeleted,
  '0031_mcp_server_scope': mcpServerScope,
  '0032_agent_rewinds': agentRewinds,
  '0033_project_folders': projectFolders,
  '0034_agent_handoff_to': agentHandoffTo,
  '0035_agent_fresh_start': agentFreshStart,
  '0036_pickup_task_sessions': pickupTaskSessions,
  '0037_drop_limit_notes': dropLimitNotes,
  '0038_default_task_titles': defaultTaskTitles,
  '0039_board_slot_pinned_at': boardSlotPinnedAt,
  '0040_task_session_config': taskSessionConfig,
  '0041_agent_waiting_prompts': agentWaitingPrompts,
  '0042_handoff_guards': handoffGuards,
};
