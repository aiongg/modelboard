import {
  ActiveAgentsSnapshot,
  FALLBACK_MODELS,
  newAgentId,
  newProjectId,
  newTaskId,
  Timestamp,
} from '@modelboard/shared';
import type { AgentId, AgentRuntimeFields, CreateAgentResponse } from '@modelboard/shared';
import request from 'supertest';
import { afterEach, expect, it } from 'vitest';
import { UnavailableAgentHostClient } from '../src/agent-host/unavailable-client.ts';
import { buildTestApp, readEvents, waitFor, type TestApp } from './helpers.ts';

let t: TestApp | null = null;
afterEach(async () => {
  await t?.close();
  t = null;
});

const now = (): Timestamp => Timestamp.parse(new Date().toISOString());

it('streams the agents that run or worked within the hour, sessions of open tasks included', async () => {
  const live: AgentId[] = [];
  const host = new (class extends UnavailableAgentHostClient {
    override liveAgents = () => Promise.resolve(live) as Promise<never>;
  })(FALLBACK_MODELS);
  t = await buildTestApp('disabled', undefined, host);
  const { app, repos, hub } = t;
  const project = newProjectId();
  await request(app).post('/api/projects').send({ id: project, path: '~/proj' }).expect(201);

  const addAgent = async (
    title: string,
    lastActivityAt: string | null,
    fields: Partial<AgentRuntimeFields> = {},
  ): Promise<AgentId> => {
    const id = newAgentId();
    const created = await request(app)
      .post(`/api/projects/${project}/agents`)
      .send({ agentId: id, title });
    const { agent } = created.body as CreateAgentResponse;
    const runtime = {
      ...agent,
      lastActivityAt: lastActivityAt === null ? null : Timestamp.parse(lastActivityAt),
      ...fields,
    };
    await repos.agents.updateRuntime(id, runtime, now());
    return id;
  };
  const onTask = async (agentId: AgentId, title: string) => {
    const id = newTaskId();
    await request(app).post(`/api/projects/${project}/tasks`).send({ id, title }).expect(201);
    await repos.agents.setTask(agentId, id, null, now());
    return id;
  };

  const old = '2026-01-01T00:00:00.000Z';
  live.push(await addAgent('Running process', old));
  await addAgent('Long ago', old);
  await addAgent('Jobs', old, { backgroundJobs: 2 });
  const context = { usedTokens: 300_000, maxTokens: 1_000_000 };
  const session = await addAgent('Session', now(), { context });
  const task = await onTask(session, 'A task');
  await onTask(await addAgent('Old session', old), 'Another task');
  const closed = await addAgent('Closed', now());
  await repos.agents.setClosed(closed, now(), now());
  const ofClosedTask = await addAgent('Done with', now());
  const closedTask = await onTask(ofClosedTask, 'Closed task');
  await request(app)
    .post(`/api/tasks/${closedTask}/close`)
    .send({ outcome: 'dropped', summary: 'x' })
    .expect(200);

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const stream = readEvents(server, '/api/agents/active');
    const stop = await stream.ready;
    await waitFor(() => stream.events.length >= 1);
    const listed = () => ActiveAgentsSnapshot.parse(stream.events.at(-1)).agents;
    expect(listed().map((a) => a.title)).toEqual(['Running process', 'Jobs', 'Session']);
    expect(listed().find((a) => a.id === session)).toMatchObject({
      context,
      task: { id: task, title: 'A task', path: '1' },
    });

    await repos.agents.setClosed(session, now(), now());
    const agent = await repos.agents.findById(session);
    if (agent) hub.publish(project, { type: 'agent.upserted', agent });
    await waitFor(() => listed().length === 2);
    stop();
  } finally {
    server.close();
  }
});
