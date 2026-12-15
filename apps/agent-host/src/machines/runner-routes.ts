import { request } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Clock, TransactionRunner } from '@modelboard/core';
import { AgentId, RunnerLaunchInput } from '@modelboard/shared';
import type { RunnerLaunchResponse, RunnerWorkersResponse } from '@modelboard/shared';
import type { Logger } from 'pino';
import { LinkError, parse, readJson, sendError, sendJson } from '../link/http.ts';
import type { RunnerWorkers } from '../supervisor/runner-workers.ts';

export interface RunnerRoutesDeps {
  workers: RunnerWorkers;
  tx: TransactionRunner;
  clock: Clock;
  /** Puts a fork's conversation in place (`makeTranscriptFork`). */
  forkTranscript: (agentId: AgentId) => Promise<void>;
  logger: Logger;
}

const ROUTE = /^\/runner\/(workers|agents)(?:\/([^/]+)(?:\/(relay|fork)(\/.*)?)?)?$/;
const SOCKET_ERRORS = new Set(['ECONNREFUSED', 'ENOENT', 'ECONNRESET', 'EPIPE']);

/**
 * Writes the hub's rows for the agent and its project, unless this machine has them: config
 * columns only on an agent it has, so the runtime columns stay the machine's own. The machine's
 * copy of the project has no machine and no numbering project, as for any project of its own.
 */
const writeRows = async (
  { tx, clock }: Pick<RunnerRoutesDeps, 'tx' | 'clock'>,
  { agent, project }: RunnerLaunchInput,
): Promise<void> => {
  const local = { ...project, machineId: null, numberingProjectId: null };
  await tx.run(async (r) => {
    if (await r.projects.findById(project.id)) await r.projects.update(local);
    else await r.projects.insert(local);
    const stored = await r.agents.findById(agent.id);
    if (!stored) {
      const parent = agent.parentAgentId ? await r.agents.findById(agent.parentAgentId) : undefined;
      await r.agents.insert({ ...agent, parentAgentId: parent ? agent.parentAgentId : null });
      return;
    }
    const now = clock.now();
    if (
      stored.title !== agent.title ||
      stored.model !== agent.model ||
      stored.effort !== agent.effort ||
      stored.account !== agent.account
    ) {
      await r.agents.updateConfig(agent.id, agent, now);
    }
    if (agent.taskId !== null && (stored.taskId !== agent.taskId || stored.role !== agent.role)) {
      await r.agents.setTask(agent.id, agent.taskId, agent.role, now);
    }
    if (stored.closedAt !== agent.closedAt) await r.agents.setClosed(agent.id, agent.closedAt, now);
  });
};

/** Sends the worker's reply on as it is; a worker that is not there is reported and checked. */
const relay = (
  deps: RunnerRoutesDeps,
  agentId: AgentId,
  req: IncomingMessage,
  res: ServerResponse,
  workerPath: string,
): void => {
  const upstream = request(
    {
      socketPath: deps.workers.socketOf(agentId),
      path: workerPath,
      method: req.method ?? 'GET',
      headers: {
        ...(req.headers['content-type'] && { 'content-type': req.headers['content-type'] }),
        ...(req.headers['content-length'] && { 'content-length': req.headers['content-length'] }),
      },
    },
    (reply) => {
      res.writeHead(reply.statusCode ?? 502, {
        ...(reply.headers['content-type'] && { 'content-type': reply.headers['content-type'] }),
        'cache-control': 'no-cache',
      });
      reply.pipe(res);
      reply.on('error', () => {
        res.destroy();
      });
    },
  );
  // The hub's host or the machine's link went away: the worker loses its subscriber at once.
  res.on('close', () => {
    upstream.destroy();
  });
  upstream.on('error', (err: NodeJS.ErrnoException) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if (SOCKET_ERRORS.has(err.code ?? '')) {
      deps.workers
        .gone(agentId, 'Interrupted: the agent process stopped.')
        .catch((e: unknown) => {
          deps.logger.error(
            { err: e, agentId },
            'resetting an agent after its worker ended failed',
          );
        })
        .finally(() => {
          sendError(res, 'unavailable', 'The agent’s worker is not running');
        });
      return;
    }
    sendError(res, 'internal', 'Relaying to the worker failed');
  });
  req.pipe(upstream);
};

/**
 * The host's routes for the hub's host (`runnerHostPaths`), served on the machine's link socket
 * and reached through the machine's API. Answers false for a path that is not one of them.
 */
export const runnerRoutes =
  (deps: RunnerRoutesDeps) =>
  async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    const match = ROUTE.exec(url.pathname);
    if (!match) return false;
    const [, kind, rawId, action, rest] = match;
    const method = req.method ?? 'GET';
    if (kind === 'workers' && rawId === undefined && method === 'GET') {
      const body: RunnerWorkersResponse = { workers: await deps.workers.list() };
      sendJson(res, 200, body);
      return true;
    }
    if (rawId === undefined) return false;
    const agentId = parse(AgentId, rawId);
    if (kind === 'workers' && action === undefined && method === 'POST') {
      const input = parse(RunnerLaunchInput, await readJson(req));
      if (input.agent.id !== agentId) {
        throw new LinkError('validation_failed', 'The agent does not match the route');
      }
      await writeRows(deps, input);
      const body: RunnerLaunchResponse = { hello: await deps.workers.ensure(agentId) };
      sendJson(res, 200, body);
      return true;
    }
    if (kind === 'workers' && action === 'relay' && rest) {
      relay(deps, agentId, req, res, `${rest}${url.search}`);
      return true;
    }
    if (kind === 'agents' && action === 'fork' && method === 'POST') {
      const input = parse(RunnerLaunchInput, await readJson(req));
      await writeRows(deps, input);
      await deps.forkTranscript(agentId);
      res.writeHead(202).end();
      return true;
    }
    return false;
  };
