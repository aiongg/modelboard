export * from './domain/errors.ts';
export type * from './domain/ports.ts';
export type * from './domain/transcript-index.ts';
export type { CoreDeps, IoDeps } from './application/deps.ts';
export { localIoDeps, projectIoDeps } from './application/deps.ts';
export { makeUseCases } from './application/index.ts';
export type { UseCases } from './application/index.ts';
export { writeMachineAgent, writeMachineProject } from './application/machine-config.ts';
export type { ApplyOptions, ApplyResult } from './application/machine-outbox.ts';
export type { AgentUseCases } from './application/agents.ts';
export type { AutoAccountUseCases, MovedAgent } from './application/auto-account.ts';
export { makeAccountUseCases } from './application/accounts.ts';
export type { AccountDeps, AccountUseCases } from './application/accounts.ts';
export { readAttachments } from './application/attachments.ts';
export type { AttachmentsRead } from './application/attachments.ts';
export type { AgentImage } from './application/files.ts';
export { AGENT_IMAGE_MAX_BYTES } from './application/files.ts';
export type { ImageMediaType } from './domain/file-content.ts';
export { kindHandler, TextEdit, TEXT_EDITS_MAX } from './application/board-kinds.ts';
export type { KindHandler } from './application/board-kinds.ts';
export { makeBoardOperations } from './application/board-operations.ts';
export type {
  BoardCreateInput,
  BoardItemRef,
  BoardListing,
  BoardOperations,
  BoardOperationsOptions,
  BoardReadResult,
  BoardUpdateInput,
  ItemScope,
} from './application/board-operations.ts';
export type { DiffUseCases } from './application/diff.ts';
export type { FileUseCases } from './application/files.ts';
export type { FsUseCases } from './application/fs.ts';
export type { GithubUseCases } from './application/github.ts';
export {
  githubContentKey,
  makeGithubSummaryUseCases,
  SUMMARY_MODEL,
} from './application/github-summary.ts';
export type { GithubSummaryDeps, GithubSummaryUseCases } from './application/github-summary.ts';
export { highlighted, makeHistoryUseCases } from './application/history.ts';
export type { HistoryDeps, HistoryUseCases } from './application/history.ts';
export type { ItemUseCases } from './application/items.ts';
export type { PushUseCases } from './application/push.ts';
export { makeSecretUseCases } from './application/secrets.ts';
export type { SecretUseCases } from './application/secrets.ts';
export {
  effectiveMcpServers,
  makeMcpServerUseCases,
  MissingSecretError,
  resolveMcpServerSecrets,
} from './application/mcp-servers.ts';
export type { McpServerUseCases, ResolvedMcpServer } from './application/mcp-servers.ts';
export { makeMcpOAuthTokens, McpOAuthSecret, mcpOAuthSecretName } from './application/mcp-oauth.ts';
export type { McpOAuthGrant, McpOAuthTokens } from './application/mcp-oauth.ts';
export { AesGcmSecretCipher } from './infrastructure/secret-cipher.ts';
export { loadSecretKeyFile, secretKeyFilePath } from './infrastructure/secret-key-file.ts';
export type { SecretKeyRing } from './infrastructure/secret-key-file.ts';
export type { SearchUseCases } from './application/search.ts';
export type { SettingsUseCases } from './application/settings.ts';
export { SPAWN_MAX } from './application/spawn-agents.ts';
export type { SpawnAgents, SpawnAgentSpec } from './application/spawn-agents.ts';
export { makeMachineImportUseCases } from './application/machine-import.ts';
export type { MachineImportResult, MachineImportUseCases } from './application/machine-import.ts';
export type { ProjectUseCases } from './application/projects.ts';
export type { BriefChange, TaskUseCases } from './application/tasks.ts';
export type { CatchupUseCases } from './application/catchups.ts';
export {
  CATCHUP_INSTRUCTIONS,
  CATCHUP_LIMITS,
  makeCatchupRefresh,
} from './application/catchup-refresh.ts';
export type { CatchupRefresh, CatchupRefreshDeps } from './application/catchup-refresh.ts';
export { NO_COVERS, parseCovers } from './domain/catchup.ts';
export { HandoffGuardState } from './domain/handoff-guard.ts';
export type { HandoffGuardRow, HeldMessage } from './domain/handoff-guard.ts';
export type { CatchupCovers, StoredCatchup } from './domain/catchup.ts';
export { briefExcerpt, feedAgent } from './application/tasks.ts';
export {
  continuationOf,
  latestSession,
  makeTaskSessionUseCases,
  SessionLimitError,
  STARTS_PER_TREE_PER_HOUR,
} from './application/task-sessions.ts';
export type { StartedSession, TaskSessionUseCases } from './application/task-sessions.ts';
export { buildRestoreContext } from './application/restore.ts';
export type { RanOut } from './application/restore.ts';
export { composeTaskPacket, handoffText } from './domain/task-packet.ts';
export type { TaskPacketInput, TaskRef } from './domain/task-packet.ts';
export { makeBoardSlotUseCases } from './application/board-slots.ts';
export type { BoardSlotDeps, BoardSlotUseCases } from './application/board-slots.ts';
export { makeProjectFolderUseCases } from './application/project-folders.ts';
export type { ProjectFolderDeps, ProjectFolderUseCases } from './application/project-folders.ts';
export { NOTES_TASK_TITLE, notesTaskId } from './domain/notes-task.ts';
export { decideClose } from './domain/task.ts';
export type { CloseRequest } from './domain/task.ts';
export {
  ClaudeAccountDirectory,
  parseAccountTable,
} from './infrastructure/claude-account-directory.ts';
export {
  ClaudeQuotaFiles,
  NO_QUOTA,
  parseHistory,
  parseQuotaReading,
  quotaWindow,
  readHistoryTail,
} from './infrastructure/claude-quota-files.ts';
export { ClaudeAccountUuids } from './infrastructure/claude-account-uuids.ts';
export { ClaudeAuth, parseAuthStatus } from './infrastructure/claude-auth.ts';
export { ClaudeLogins, loginError, loginUrl } from './infrastructure/claude-logins.ts';
export { EmbedHelper } from './infrastructure/history/embed-helper.ts';
export type { EmbedHelperOptions, HitSource } from './infrastructure/history/embed-helper.ts';
export { GitHistoryProjectFolder } from './infrastructure/history/git-project-folder.ts';
export { SqliteTranscriptIndex } from './infrastructure/history/sqlite-transcript-index.ts';
export { CachedGithub, NO_GITHUB } from './infrastructure/cached-github.ts';
export { GitCli, NO_GIT } from './infrastructure/git-cli.ts';
export { GhCliGithub } from './infrastructure/gh-cli-github.ts';
export {
  buildQuery,
  mapGraphqlDetail,
  mapGraphqlResponse,
} from './infrastructure/github-graphql.ts';
export { systemClock } from './infrastructure/clock.ts';
export {
  createDatabase,
  databaseLabel,
  disableOutboxCapture,
  enableOutboxCapture,
  isPostgresUrl,
} from './infrastructure/db/database.ts';
export type {
  AppDatabase,
  DatabaseConfig,
  DatabaseDialect,
  DatabaseOptions,
} from './infrastructure/db/database.ts';
export { checkMigrations, runMigrations } from './infrastructure/db/migrate.ts';
export type { Database } from './infrastructure/db/schema.ts';
export {
  fromWire,
  IO_METHODS,
  IO_PATH_SCOPE,
  ioReply,
  ioPathArg,
  linkIoPorts,
  toWire,
} from './infrastructure/link-io.ts';
export type { IoCall, IoPortName } from './infrastructure/link-io.ts';
export { NodeFileSystem } from './infrastructure/node-file-system.ts';
export {
  defaultSocketPath,
  listenOnSocket,
  peerApiFiles,
  socketInUse,
} from './infrastructure/socket-path.ts';
export { NO_TRANSCRIPTS } from './infrastructure/no-transcripts.ts';
export { NO_TEXT_SEARCH, RipgrepTextSearch } from './infrastructure/ripgrep-text-search.ts';
export { FILE_SEARCH_MAX_LINES } from './application/files.ts';
export { createRepositories, KyselyTransactionRunner } from './infrastructure/transaction.ts';
export { KyselyMachineOutboxRepository } from './infrastructure/repositories/kysely-machine-outbox-repository.ts';
export { KyselyOutboxRepository } from './infrastructure/repositories/kysely-outbox-repository.ts';
export { MARK_KINDS } from './domain/ports.ts';
export type { RepositoryLogger } from './infrastructure/repositories/kysely-board-item-repository.ts';
export {
  parseSnapshot,
  planProjectImport,
  SNAPSHOT_TABLES,
  snapshotLines,
} from './domain/machine-snapshot.ts';
export type {
  IncomingProject,
  MachineSnapshot,
  ProjectImportPlan,
  SnapshotHeader,
  SnapshotRow,
  SnapshotTableName,
} from './domain/machine-snapshot.ts';
