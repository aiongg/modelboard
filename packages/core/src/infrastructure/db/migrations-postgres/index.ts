import type { Migration } from 'kysely/migration';
import * as agentsParentAgentId from '../migrations/0009_agents_parent_agent_id.ts';
import * as importTasks from '../migrations/0013_import_tasks.ts';
import * as baseline from './0008_baseline.ts';
import * as githubSummaries from './0010_github_summaries.ts';
import * as projects from './0011_projects.ts';
import * as tasks from './0012_tasks.ts';
import * as pushSubscriptions from './0014_push_subscriptions.ts';
import * as search from './0015_search.ts';
import * as closeWindowlessChats from '../migrations/0016_close_windowless_chats.ts';
import * as taskMergedInto from '../migrations/0017_task_merged_into.ts';
import * as taskChats from '../migrations/0018_task_chats.ts';
import * as taskPaths from '../migrations/0019_task_paths.ts';
import * as taskCatchups from './0020_task_catchups.ts';
import * as agentBackgroundJobs from '../migrations/0021_agent_background_jobs.ts';
import * as agentForkedFrom from '../migrations/0022_agent_forked_from.ts';
import * as machineReplicas from './0023_machine_replicas.ts';
import * as projectPaths from './0024_project_paths.ts';
import * as agentBackgroundTasks from '../migrations/0026_agent_background_tasks.ts';
import * as secrets from './0027_secrets.ts';
import * as mcpServers from './0028_mcp_servers.ts';
import * as mcpServerStatus from './0029_mcp_server_status.ts';
import * as projectDeleted from '../migrations/0030_project_deleted.ts';
import * as mcpServerScope from '../migrations/0031_mcp_server_scope.ts';
import * as agentRewinds from '../migrations/0032_agent_rewinds.ts';
import * as agentHandoffTo from '../migrations/0034_agent_handoff_to.ts';
import * as agentFreshStart from '../migrations/0035_agent_fresh_start.ts';
import * as pickupTaskSessions from '../migrations/0036_pickup_task_sessions.ts';
import * as dropLimitNotes from '../migrations/0037_drop_limit_notes.ts';
import * as defaultTaskTitles from '../migrations/0038_default_task_titles.ts';
import * as agentWaitingPrompts from '../migrations/0041_agent_waiting_prompts.ts';
import * as handoffGuards from './0042_handoff_guards.ts';

/**
 * PostgreSQL's migrations. The baseline creates what SQLite's 0001-0008 end in; later migrations
 * take the same name on both engines, and one Kysely writes the same for both is shared.
 */
export const postgresMigrations: Record<string, Migration> = {
  '0008_baseline': baseline,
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
  '0026_agent_background_tasks': agentBackgroundTasks,
  '0027_secrets': secrets,
  '0028_mcp_servers': mcpServers,
  '0029_mcp_server_status': mcpServerStatus,
  '0030_project_deleted': projectDeleted,
  '0031_mcp_server_scope': mcpServerScope,
  '0032_agent_rewinds': agentRewinds,
  '0034_agent_handoff_to': agentHandoffTo,
  '0035_agent_fresh_start': agentFreshStart,
  '0036_pickup_task_sessions': pickupTaskSessions,
  '0037_drop_limit_notes': dropLimitNotes,
  '0038_default_task_titles': defaultTaskTitles,
  '0041_agent_waiting_prompts': agentWaitingPrompts,
  '0042_handoff_guards': handoffGuards,
};
