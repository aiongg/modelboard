import type {
  AccountUseCases,
  BoardSlotUseCases,
  ProjectFolderUseCases,
  GithubSummaryUseCases,
  HistoryUseCases,
  McpOAuthTokens,
  McpServerUseCases,
  OutboxRepository,
  ProjectRepository,
  SecretUseCases,
  UseCases,
} from '@modelboard/core';
import { NotFoundError } from '@modelboard/core';
import type { MachineUpdateAttempt, MetaResponse } from '@modelboard/shared';
import compression from 'compression';
import type { Express, RequestHandler } from 'express';
import express from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import type { AgentHostClient } from '../agent-host/client.ts';
import type { HubLink } from '../machines/hub-link.ts';
import type { MachineLinks } from '../machines/machine-links.ts';
import { MachineUpdates } from '../machines/machine-updates.ts';
import type { MachineMoves } from '../machines/move.ts';
import type { RunnerSwitch } from '../machines/runner-switch.ts';
import type { PairingCodes } from '../machines/pairing-codes.ts';
import type { AuthOptions } from './auth.ts';
import { createAuth, requireJsonForMutations } from './auth.ts';
import { ActiveAgentsFeed } from './active-agents-feed.ts';
import type { ChatActivityFeed } from './chat-activity-feed.ts';
import { errorHandler } from './errors.ts';
import {
  machineQueryHandler,
  machinesHandler,
  remoteProjectHandler,
  runnerForward,
} from './machines.ts';
import { runnerRouter } from './runner.ts';
import type { RunnerStore } from './runner.ts';
import type { InstallFiles } from './pairing.ts';
import { hubLinkRouter, pairingCodesRouter, pairRouter } from './pairing.ts';
import type { PushNotifier } from '../push/notifier.ts';
import type { RealtimeHub } from './realtime-hub.ts';
import { agentsRouter } from './routes/agents.ts';
import { boardRouter } from './routes/board.ts';
import { chatsRouter } from './routes/chats.ts';
import { searchRouter } from './routes/search.ts';
import { commandsRouter } from './routes/commands.ts';
import { filesRouter } from './routes/files.ts';
import { uploadsRouter } from './routes/uploads.ts';
import { fsRouter } from './routes/fs.ts';
import { itemsRouter } from './routes/items.ts';
import { diffRouter } from './routes/diff.ts';
import { githubRouter } from './routes/github.ts';
import { historyRouter } from './routes/history.ts';
import { healthHandler, metaRouter } from './routes/meta.ts';
import { mockupFrameHandler } from './routes/mockup-frame.ts';
import { claudeAccountsRouter } from './routes/claude-accounts.ts';
import { pushRouter } from './routes/push.ts';
import { MCP_OAUTH_CALLBACK_PATH, McpOAuth, PendingOAuthFlows } from './mcp-oauth.ts';
import { mcpOAuthCallbackRouter, mcpServersRouter } from './routes/mcp-servers.ts';
import { secretsRouter } from './routes/secrets.ts';
import { settingsRouter } from './routes/settings.ts';
import { projectFoldersRouter } from './routes/project-folders.ts';
import { projectsRouter } from './routes/projects.ts';
import { projectTasksRouter, tasksRouter } from './routes/tasks.ts';

export interface AppDeps {
  useCases: UseCases;
  /** The owner's board of this instance. */
  boardSlots: BoardSlotUseCases;
  /** The owner's project folders of this instance. */
  projectFolders: ProjectFolderUseCases;
  githubSummaries: GithubSummaryUseCases;
  /** Search and reader over this machine's transcript index. */
  history: HistoryUseCases;
  /** This machine's Claude accounts and their sign-in here. */
  accounts: AccountUseCases;
  hub: RealtimeHub;
  pushNotifier: PushNotifier;
  /** Encrypted credentials: written through `/api/secrets`, never read back. */
  secrets: SecretUseCases;
  /** MCP servers: written through `/api/mcp-servers`; secret references stay references. */
  mcpServers: McpServerUseCases;
  /** MCP servers' OAuth tokens, written on the sign-in callback. */
  mcpOAuthTokens: McpOAuthTokens;
  /** Sign-ins waiting for their callback; tests pass their own clock through it. */
  mcpOAuthFlows?: PendingOAuthFlows | undefined;
  chatActivity: ChatActivityFeed;
  host: AgentHostClient;
  meta: MetaResponse;
  auth: AuthOptions;
  /** As a hub: the machines paired with this instance, managed under `/api/machines`. */
  machines: MachineLinks;
  /** As a hub: the moves of machines' data into this instance's database. */
  moves: MachineMoves;
  /** As a machine: its mode, and the switch its hub asks for. */
  modes: RunnerSwitch;
  pairingCodes: PairingCodes;
  /** As a hub: the installer and the running release's source, for machines. */
  install: InstallFiles;
  /** As a machine: this instance's link to its hub. */
  hubLink: HubLink;
  /** As a machine: the update it started to its hub's release (`SelfUpdater.pending`). */
  updateAttempt?: (() => Promise<MachineUpdateAttempt | null>) | undefined;
  /** Finds a project's machine, to forward its files, uploads and commands. */
  projectRepo: Pick<ProjectRepository, 'findById'>;
  /** This machine's outbox, served to its hub's host (`/api/runner/outbox`). */
  outbox: OutboxRepository;
  /** The config push's writes, as a machine. */
  runnerStore: RunnerStore;
  /** This machine's agent host socket, which `/api/runner/host` passes on to. */
  hostSocketPath: string;
  logger: Logger;
  staticDir?: string | undefined;
}

/** The request as logged, without the OAuth callback's code and state. */
const withoutOAuthQuery = <T extends { url?: string; query?: unknown }>(req: T): T =>
  req.url?.startsWith(MCP_OAUTH_CALLBACK_PATH)
    ? { ...req, url: MCP_OAUTH_CALLBACK_PATH, query: {} }
    : req;

export const createApp = ({
  useCases,
  boardSlots,
  projectFolders,
  githubSummaries,
  history,
  accounts,
  hub,
  pushNotifier,
  secrets,
  mcpServers,
  mcpOAuthTokens,
  mcpOAuthFlows = new PendingOAuthFlows(),
  chatActivity,
  host,
  meta,
  auth,
  machines,
  moves,
  modes,
  pairingCodes,
  install,
  hubLink,
  updateAttempt,
  projectRepo,
  outbox,
  hostSocketPath,
  runnerStore,
  logger,
  staticDir,
}: AppDeps): Express => {
  const app = express();
  app.disable('x-powered-by');
  // The reverse proxy connects from loopback; its X-Forwarded-Proto decides the cookie's Secure flag.
  app.set('trust proxy', 'loopback');
  app.use(helmet());
  app.use(pinoHttp({ logger, serializers: { req: withoutOAuthQuery } }));

  const { routes: authRoutes, guard, sessionGuard, notFromHub } = createAuth(auth);
  // Ahead of compression and the body parser: bodies and responses pass through as they are,
  // and the machine applies its own content-type rule and limits.
  app.use(
    '/api/machines',
    sessionGuard,
    machinesHandler(machines, moves, new MachineUpdates(machines, logger), host),
  );
  // `?machine=<id>` asks a machine instead, over its link.
  const forward = runnerForward(machines);
  app.use(
    ['/api/history', '/api/claude-accounts', '/api/models'],
    sessionGuard,
    machineQueryHandler(forward),
  );
  const remote = (segment: string) => remoteProjectHandler(projectRepo, forward, segment);

  app.use(compression());
  const browserJson: RequestHandler = express.json({ limit: '256kb' });
  // From the hub: a message for a worker here carries its attached items, mockups among them.
  const linkJson: RequestHandler = express.json({ limit: '32mb' });
  app.use((req, res, next) => {
    (auth.linked.has(req) ? linkJson : browserJson)(req, res, next);
  });

  const api = express.Router();
  api.use(requireJsonForMutations);
  api.get('/health', healthHandler);
  api.get('/mockup-frame', mockupFrameHandler);
  api.use(authRoutes);
  api.use('/link', notFromHub, pairRouter(pairingCodes, machines.registry, install));
  api.use('/pairing-codes', sessionGuard, pairingCodesRouter(pairingCodes));
  api.use('/hub', sessionGuard, hubLinkRouter(hubLink));
  const mcpOAuth = new McpOAuth({
    mcpServers,
    secrets,
    tokens: mcpOAuthTokens,
    flows: mcpOAuthFlows,
    logger,
  });
  // The authorization server's redirect: authenticated by its single-use state, not the session.
  api.use(MCP_OAUTH_CALLBACK_PATH.replace(/^\/api/, ''), mcpOAuthCallbackRouter(mcpOAuth));
  api.use(guard);
  api.use(metaRouter(meta));
  // `/workspaces…` is what projects' routes were called before, for browsers and hubs still on
  // that release. Remove after the next release.
  api.use((req, _res, next) => {
    req.url = req.url.replace(/^\/workspaces(?=[/?]|$)/, '/projects');
    next();
  });
  api.use(
    '/runner',
    runnerRouter(outbox, auth.linked, hostSocketPath, runnerStore, {
      files: useCases.files,
      projects: useCases.projects,
      history,
      accounts,
      settings: useCases.settings,
      host,
      modes,
      updateAttempt: updateAttempt ?? (() => Promise.resolve(null)),
    }),
  );
  api.use('/fs', fsRouter(useCases.fs));
  api.use(
    '/projects/:projectId/commands',
    commandsRouter(useCases.projects, host, remote('commands')),
  );
  api.use('/projects/:projectId/files', filesRouter(useCases.files, remote('files')));
  api.use('/projects/:projectId/uploads', uploadsRouter(useCases.files, remote('uploads')));
  api.use('/projects/:projectId/diff', diffRouter(useCases.diff));
  api.use('/projects/:projectId/github', githubRouter(useCases.github, githubSummaries));
  api.use('/projects/:projectId/tasks', projectTasksRouter(useCases.tasks));
  api.use('/projects', projectsRouter(useCases.projects, useCases.agents, hub));
  api.use('/chats', chatsRouter(chatActivity));
  api.use('/search', searchRouter(useCases.search));
  api.use('/history', historyRouter(history));
  const activeAgents = new ActiveAgentsFeed(hub, useCases.agents, host, logger);
  api.use('/agents', agentsRouter(useCases.agents, host, useCases.settings, activeAgents));
  api.use(itemsRouter(useCases.items));
  api.use(tasksRouter(useCases.tasks, useCases.taskSessions, host, hub, logger));
  api.use('/board', boardRouter(boardSlots, hub));
  api.use('/project-folders', projectFoldersRouter(projectFolders));
  api.use('/push', pushRouter(useCases.push, pushNotifier));
  api.use('/secrets', secretsRouter(secrets));
  api.use('/mcp-servers', mcpServersRouter(mcpServers, mcpOAuth));
  api.use(settingsRouter(useCases.settings, host));
  api.use('/claude-accounts', claudeAccountsRouter(accounts));
  api.use((req, _res, next) => {
    next(new NotFoundError('route', req.path));
  });
  app.use('/api', api);

  if (staticDir) {
    app.use(express.static(staticDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      // `root` matters: `send` 404s a full path with a dot folder in it (releases are under ~/.local).
      res.sendFile('index.html', { root: staticDir }, (err) => {
        if (err) next(err);
      });
    });
  }

  app.use(errorHandler(logger));
  return app;
};
