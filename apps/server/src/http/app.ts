import compression from 'compression';
import type { Express } from 'express';
import express from 'express';
import helmet from 'helmet';
import { join } from 'node:path';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import type { BoardUseCases } from '../application/boards.ts';
import type { NoteUseCases } from '../application/notes.ts';
import { NotFoundError } from '../domain/errors.ts';
import { errorHandler } from './errors.ts';
import { boardsRouter } from './routes/boards.ts';
import { healthRouter } from './routes/health.ts';
import { notesRouter } from './routes/notes.ts';

export interface AppDeps {
  useCases: { boards: BoardUseCases; notes: NoteUseCases };
  logger: Logger;
  staticDir?: string | undefined;
}

export const createApp = ({ useCases, logger, staticDir }: AppDeps): Express => {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(compression());
  app.use(pinoHttp({ logger }));
  app.use(express.json({ limit: '256kb' }));

  const api = express.Router();
  api.use(healthRouter());
  api.use('/boards', boardsRouter(useCases.boards, useCases.notes));
  api.use('/notes', notesRouter(useCases.notes));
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
      res.sendFile(join(staticDir, 'index.html'), (err) => {
        if (err) next(err);
      });
    });
  }

  app.use(errorHandler(logger));
  return app;
};
