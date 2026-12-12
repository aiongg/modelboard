import type { AuthStatusResponse } from '@modelboard/shared';
import { LoginInput } from '@modelboard/shared';
import type { Request, RequestHandler } from 'express';
import { Router } from 'express';
import type { AuthFile, AuthRecord } from '../auth/auth-file.ts';
import { verifyPassword } from '../auth/auth-file.ts';
import {
  clearedSessionCookie,
  issueSession,
  readCookie,
  SESSION_COOKIE,
  sessionCookie,
  verifySession,
} from '../auth/session.ts';
import { FailureThrottle } from '../auth/throttle.ts';
import type { LinkedRequests } from '../machines/hub-link.ts';
import { ApiHttpError } from './errors.ts';
import { parseWith } from './validate.ts';

/** `disabled` exists for tests only; the config refuses it in production. */
export const AUTH_MODES = ['password', 'disabled'] as const;
export type AuthMode = (typeof AUTH_MODES)[number];

export interface AuthOptions {
  mode: AuthMode;
  authFile: AuthFile;
  /** Requests from this instance's hub, which get in without a session. */
  linked: LinkedRequests;
  now?: () => number;
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * With SameSite=Strict cookies, requiring a JSON content type keeps other sites from posting
 * forms or simple requests to the api. Uploads may PUT raw bytes: another site can't send a PUT
 * without a CORS preflight, which the api never grants.
 */
export const requireJsonForMutations: RequestHandler = (req, _res, next) => {
  // Read the header itself: req.is() answers null for bodyless requests such as DELETE.
  const type = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
  const rawPut = req.method === 'PUT' && type === 'application/octet-stream';
  if (MUTATING.has(req.method) && type !== 'application/json' && !rawPut) {
    next(new ApiHttpError('validation_failed', 'Content-Type must be application/json'));
    return;
  }
  next();
};

/**
 * `/auth/status|login|logout` (public); `guard`, which every other route sits behind and which
 * takes a browser session or a request from this instance's hub; and `sessionGuard`, which
 * takes a browser session only, for the routes that pair and reach machines.
 */
export const createAuth = ({ mode, authFile, linked, now = Date.now }: AuthOptions) => {
  // One password: guessing is throttled process-wide.
  const throttle = new FailureThrottle(now);
  // req.secure honours X-Forwarded-Proto from the loopback reverse proxy (trust proxy).
  const secure = (req: Request): boolean => req.secure;

  const authenticated = (req: Request, record: AuthRecord): boolean => {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    return token !== null && verifySession(token, record.secret, now());
  };

  const routes = Router();

  routes.get('/auth/status', async (req, res) => {
    let response: AuthStatusResponse;
    if (mode === 'disabled') {
      response = { configured: true, authenticated: true };
    } else {
      const record = await authFile.load();
      response = {
        configured: record !== null,
        authenticated: !!record && authenticated(req, record),
      };
    }
    res.json(response);
  });

  routes.post('/auth/login', async (req, res) => {
    const { password } = parseWith(LoginInput, req.body);
    if (mode === 'disabled') {
      res.status(204).end();
      return;
    }
    throttle.check();
    const record = await authFile.load();
    if (!record) throw new ApiHttpError('auth_not_configured', 'No password is set');
    if (!(await verifyPassword(password, record))) {
      throttle.fail();
      throw new ApiHttpError('unauthenticated', 'Wrong password');
    }
    throttle.succeed();
    res.setHeader('Set-Cookie', sessionCookie(issueSession(record.secret, now()), secure(req)));
    res.status(204).end();
  });

  routes.post('/auth/logout', (req, res) => {
    res.setHeader('Set-Cookie', clearedSessionCookie(secure(req)));
    res.status(204).end();
  });

  const checkSession = (req: Request, next: (err?: unknown) => void): void => {
    if (mode === 'disabled') {
      next();
      return;
    }
    authFile
      .load()
      .then((record) => {
        if (!record) {
          next(new ApiHttpError('auth_not_configured', 'No password is set'));
        } else if (!authenticated(req, record)) {
          next(new ApiHttpError('unauthenticated', 'Log in first'));
        } else {
          next();
        }
      })
      .catch(next);
  };

  /** A machine with no password set still serves its hub. */
  const guard: RequestHandler = (req, _res, next) => {
    if (linked.has(req)) next();
    else checkSession(req, next);
  };

  /**
   * Requests from a hub never reach these routes: a hub cannot pass requests on to this
   * instance's own machines, nor pair or unpair it.
   */
  const sessionGuard: RequestHandler = (req, _res, next) => {
    if (linked.has(req)) {
      next(new ApiHttpError('forbidden', 'Not open to requests from a hub'));
      return;
    }
    checkSession(req, next);
  };

  /** The public pairing route: open to anyone but this instance's hub. */
  const notFromHub: RequestHandler = (req, _res, next) => {
    next(
      linked.has(req)
        ? new ApiHttpError('forbidden', 'Not open to requests from a hub')
        : undefined,
    );
  };

  return { routes, guard, sessionGuard, notFromHub };
};
