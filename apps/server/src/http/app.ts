import type { HistoryUseCases, UseCases } from '@modelboard/core';
import { NotFoundError } from '@modelboard/core';
import type { MetaResponse } from '@modelboard/shared';
import compression from 'compression';
import type { Express } from 'express';
import express from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import type { AgentHostClient } from '../agent-host/client.ts';
import type { MachineDirectory } from '../machines/machines-file.ts';
import type { AuthOptions } from './auth.ts';
import { createAuth, requireJsonForMutations } from './auth.ts';
import type { ChatActivityFeed } from './chat-activity-feed.ts';
import { errorHandler } from './errors.ts';
import { machinesHandler } from './machines.ts';
import type { RealtimeHub } from './realtime-hub.ts';
import { agentsRouter } from './routes/agents.ts';
import { chatsRouter } from './routes/chats.ts';
import { commandsRouter } from './routes/commands.ts';
import { filesRouter } from './routes/files.ts';
import { uploadsRouter } from './routes/uploads.ts';
import { fsRouter } from './routes/fs.ts';
import { itemsRouter } from './routes/items.ts';
import { diffRouter } from './routes/diff.ts';
import { githubRouter } from './routes/github.ts';
import { historyRouter } from './routes/history.ts';
import { healthHandler, metaRouter } from './routes/meta.ts';
import { settingsRouter } from './routes/settings.ts';
import { workspacesRouter } from './routes/workspaces.ts';

export interface AppDeps {
  useCases: UseCases;
  /** Search and reader over this machine's transcript index. */
  history: HistoryUseCases;
  hub: RealtimeHub;
  chatActivity: ChatActivityFeed;
  host: AgentHostClient;
  meta: MetaResponse;
  auth: AuthOptions;
  /** Other instances reachable under `/api/machines/<id>/`. */
  machines: MachineDirectory;
  logger: Logger;
  staticDir?: string | undefined;
}

export const createApp = ({
  useCases,
  history,
  hub,
  chatActivity,
  host,
  meta,
  auth,
  machines,
  logger,
  staticDir,
}: AppDeps): Express => {
  const app = express();
  app.disable('x-powered-by');
  // The reverse proxy connects from loopback; its X-Forwarded-Proto decides the cookie's Secure flag.
  app.set('trust proxy', 'loopback');
  app.use(helmet());
  app.use(pinoHttp({ logger }));

  const { routes: authRoutes, guard, sessionGuard } = createAuth(auth);
  // Ahead of compression and the body parser: bodies and responses pass through as they are,
  // and the machine applies its own content-type rule and limits.
  app.use('/api/machines', sessionGuard, machinesHandler(machines));

  app.use(compression());
  app.use(express.json({ limit: '256kb' }));

  const api = express.Router();
  api.use(requireJsonForMutations);
  api.get('/health', healthHandler);
  api.use(authRoutes);
  api.use(guard);
  api.use(metaRouter(meta));
  api.use('/fs', fsRouter(useCases.fs));
  api.use('/workspaces/:workspaceId/commands', commandsRouter(useCases.workspaces, host));
  api.use('/workspaces/:workspaceId/files', filesRouter(useCases.files));
  api.use('/workspaces/:workspaceId/uploads', uploadsRouter(useCases.files));
  api.use('/workspaces/:workspaceId/diff', diffRouter(useCases.diff));
  api.use('/workspaces/:workspaceId/github', githubRouter(useCases.github));
  api.use('/workspaces', workspacesRouter(useCases.workspaces, useCases.agents, hub));
  api.use('/chats', chatsRouter(chatActivity));
  api.use('/history', historyRouter(history));
  api.use('/agents', agentsRouter(useCases.agents, useCases.items, host, useCases.settings));
  api.use(itemsRouter(useCases.items, host));
  api.use(settingsRouter(useCases.settings, host));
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
