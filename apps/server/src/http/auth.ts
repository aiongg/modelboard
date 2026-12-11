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
import { ApiHttpError } from './errors.ts';
import { parseWith } from './validate.ts';

/** `disabled` exists for tests only; the config refuses it in production. */
export const AUTH_MODES = ['password', 'disabled'] as const;
export type AuthMode = (typeof AUTH_MODES)[number];

export interface AuthOptions {
  mode: AuthMode;
  authFile: AuthFile;
  now?: () => number;
}

const FREE_FAILURES = 3;
const MAX_LOCK_MS = 60_000;

/** Guessing is throttled process-wide: there is one password. */
class LoginThrottle {
  #failures = 0;
  #lockedUntil = 0;

  constructor(private readonly now: () => number) {}

  check(): void {
    const wait = this.#lockedUntil - this.now();
    if (wait > 0) {
      throw new ApiHttpError(
        'too_many_attempts',
        `Too many attempts; wait ${Math.ceil(wait / 1000)} s`,
      );
    }
  }

  fail(): void {
    this.#failures++;
    if (this.#failures >= FREE_FAILURES) {
      this.#lockedUntil =
        this.now() + Math.min(MAX_LOCK_MS, 250 * 2 ** (this.#failures - FREE_FAILURES));
    }
  }

  succeed(): void {
    this.#failures = 0;
    this.#lockedUntil = 0;
  }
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

/** `/auth/status|login|logout` (public) and the guard every other route sits behind. */
export const createAuth = ({ mode, authFile, now = Date.now }: AuthOptions) => {
  const throttle = new LoginThrottle(now);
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

  const guard: RequestHandler = (req, _res, next) => {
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

  return { routes, guard };
};
