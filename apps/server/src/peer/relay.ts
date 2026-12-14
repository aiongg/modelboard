import type { AgentUseCases } from '@modelboard/core';
import { NotFoundError } from '@modelboard/core';
import type {
  PeerAgentResponse,
  PeerAgentsResponse,
  PeerMachine,
  PeerMachinesResponse,
  PeerRequest,
  PeerSendInput,
  PeerSender,
} from '@modelboard/shared';
import {
  ApiErrorBody,
  HUB_MACHINE_ID,
  PEER_BASE_ON_HUB,
  PEER_BASE_ON_MACHINE,
  PeerAgentResponse as PeerAgentResponseSchema,
  PeerAgentsResponse as PeerAgentsResponseSchema,
  peerRoutePaths,
  withProjectNames,
} from '@modelboard/shared';
import type { z } from 'zod';
import { ApiHttpError } from '../http/errors.ts';
import type { HubLink } from '../machines/hub-link.ts';
import type { MachineLinks } from '../machines/machine-links.ts';
import type { LocalPeer } from './local-peer.ts';

/** How long a call to another instance may take. */
const PEER_TIMEOUT_MS = 15_000;

/** What the peer api answers: a JSON body, or 202 without one for a send. */
export type PeerResult =
  PeerMachinesResponse | PeerAgentsResponse | PeerAgentResponse | { accepted: true };

interface Answer {
  status: number;
  body: unknown;
}

/** One call to another instance's peer routes. */
type Call = (method: 'GET' | 'POST', path: string, body?: unknown) => Promise<Answer>;

const unavailable = (name: string, reason: string): ApiHttpError =>
  new ApiHttpError('machine_unavailable', `${name} ${reason}`);

/**
 * Routes the peer api's requests (`PeerRequest`) for the agents of this instance: to this
 * instance, to a machine paired with it, or to its hub. The caller is an agent here; its title
 * is read here, not taken from the request.
 */
export class PeerRelay {
  constructor(
    private readonly deps: {
      agents: AgentUseCases;
      local: LocalPeer;
      machines: MachineLinks;
      hubLink: HubLink;
    },
  ) {}

  async handle(request: PeerRequest): Promise<PeerResult> {
    const caller = await this.deps.agents.getAgent(request.from).catch((err: unknown) => {
      if (err instanceof NotFoundError) {
        throw new ApiHttpError('forbidden', 'The caller is not an agent on this computer');
      }
      throw err;
    });
    if (request.op === 'machines') return { machines: await this.#machines() };
    const { local } = this.deps;
    const machine = request.machine;
    if (machine === undefined) {
      switch (request.op) {
        case 'list':
          return { agents: await local.list({ agentId: caller.id }) };
        case 'read':
          return { agent: await local.read(request.agentId, { agentId: caller.id }) };
        case 'send':
          await local.send(
            request.agentId,
            {
              messageId: request.messageId,
              text: request.text,
              ...(request.midTurn === true && { midTurn: true }),
            },
            { agentId: caller.id, agentSend: true, hops: request.hops },
          );
          return { accepted: true };
      }
    }
    const target = await this.#target(machine);
    const sender: PeerSender = {
      machineId: target.senderMachineId,
      machineName: target.senderMachineName,
      agentId: caller.id,
      title: caller.title,
    };
    switch (request.op) {
      case 'list':
        return expect(
          await target.call('GET', peerRoutePaths.agents(target.base)),
          PeerAgentsResponseSchema,
          target.name,
        );
      case 'read':
        return expect(
          await target.call('GET', peerRoutePaths.agent(target.base, request.agentId)),
          PeerAgentResponseSchema,
          target.name,
        );
      case 'send': {
        const body: PeerSendInput = {
          messageId: request.messageId,
          text: request.text,
          sender,
          hops: request.hops,
        };
        expectAccepted(
          await target.call('POST', peerRoutePaths.messages(target.base, request.agentId), body),
          target.name,
        );
        return { accepted: true };
      }
    }
  }

  async #machines(): Promise<PeerMachine[]> {
    const { machines, hubLink } = this.deps;
    const paired = await machines.registry.list();
    const hub = hubLink.hub();
    return [
      ...(hub ? [{ id: HUB_MACHINE_ID, name: hub.displayName, online: hub.online }] : []),
      ...paired.map((m) => ({ id: m.id, name: m.name, online: machines.isOnline(m.id) })),
    ];
  }

  async #target(machine: string): Promise<{
    name: string;
    base: string;
    senderMachineId: string;
    senderMachineName: string;
    call: Call;
  }> {
    const { machines, hubLink } = this.deps;
    const hub = hubLink.hub();
    if (machine === HUB_MACHINE_ID) {
      if (hub === null) throw new NotFoundError('machine', machine);
      const name = hub.displayName;
      return {
        name,
        base: PEER_BASE_ON_HUB,
        senderMachineId: hub.machineId,
        senderMachineName: hub.name,
        call: async (method, path, body) => {
          if (!hub.online) throw unavailable(name, 'is offline');
          return callHub(hub, name, method, path, body);
        },
      };
    }
    const paired = await machines.registry.get(machine);
    if (!paired) {
      // A hub does not relay between its machines.
      if (hub !== null) {
        throw new ApiHttpError(
          'forbidden',
          'Agents here reach only this computer and its hub, not other machines of the hub',
        );
      }
      throw new NotFoundError('machine', machine);
    }
    return {
      name: paired.name,
      base: PEER_BASE_ON_MACHINE,
      senderMachineId: HUB_MACHINE_ID,
      senderMachineName: '',
      call: (method, path, body) => callMachine(machines, paired, method, path, body),
    };
  }
}

const callHub = async (
  hub: { hubUrl: string; credential: string },
  name: string,
  method: 'GET' | 'POST',
  path: string,
  body: unknown,
): Promise<Answer> => {
  let res: Response;
  try {
    res = await fetch(`${hub.hubUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${hub.credential}`,
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      redirect: 'error',
      signal: AbortSignal.timeout(PEER_TIMEOUT_MS),
    });
  } catch {
    throw unavailable(name, 'cannot be reached');
  }
  const text = await res.text().catch(() => '');
  return { status: res.status, body: parseJson(text) };
};

const callMachine = (
  machines: MachineLinks,
  machine: { id: string; name: string },
  method: 'GET' | 'POST',
  path: string,
  body: unknown,
): Promise<Answer> =>
  new Promise((resolve, reject) => {
    const stream = machines.request(machine.id, {
      ':method': method,
      ':path': path,
      ...(body !== undefined && { 'content-type': 'application/json' }),
    });
    if (!stream) {
      reject(unavailable(machine.name, 'is offline'));
      return;
    }
    let status = 0;
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      stream.close();
    }, PEER_TIMEOUT_MS);
    stream.on('error', () => undefined);
    stream.on('response', (headers) => {
      status = headers[':status'] ?? 502;
    });
    stream.on('data', (chunk: Buffer) => chunks.push(chunk));
    stream.on('close', () => {
      clearTimeout(timer);
      if (status === 0) {
        reject(unavailable(machine.name, 'did not answer'));
        return;
      }
      resolve({ status, body: parseJson(Buffer.concat(chunks).toString('utf8')) });
    });
    stream.end(body === undefined ? undefined : JSON.stringify(body));
  });

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
};

/** The other instance's refusal as this instance's error, its code and message kept. */
const failure = ({ status, body }: Answer, name: string): ApiHttpError => {
  // The receiver's 401 means this instance's credential was refused, not the caller's.
  if (status === 401) return new ApiHttpError('forbidden', `${name} refused this computer`);
  const parsed = ApiErrorBody.safeParse(body);
  if (parsed.success && parsed.data.error.code !== 'unauthenticated') {
    return new ApiHttpError(parsed.data.error.code, parsed.data.error.message);
  }
  return unavailable(name, `answered ${String(status)}`);
};

const expect = <T>(answer: Answer, schema: z.ZodType<T>, name: string): T => {
  if (answer.status !== 200) throw failure(answer, name);
  const parsed = schema.safeParse(withProjectNames(answer.body));
  if (!parsed.success) throw unavailable(name, 'sent an unexpected answer');
  return parsed.data;
};

const expectAccepted = (answer: Answer, name: string): void => {
  if (answer.status !== 202) throw failure(answer, name);
};
