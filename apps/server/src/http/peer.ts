import type { PeerAgentResponse, PeerAgentsResponse, PeerMessageSource } from '@modelboard/shared';
import { AgentId, HUB_MACHINE_ID, PeerSendInput } from '@modelboard/shared';
import type { Request } from 'express';
import { Router } from 'express';
import { AddressThrottle } from '../auth/throttle.ts';
import type { HubLink, LinkedRequests } from '../machines/hub-link.ts';
import { readBearer } from '../machines/link-protocol.ts';
import type { MachineRegistry } from '../machines/registry.ts';
import type { LocalPeer } from '../peer/local-peer.ts';
import { ApiHttpError } from './errors.ts';
import { parseWith } from './validate.ts';

/** The machine a peer request came from, as this instance names it. */
interface SendingMachine {
  machineId: string;
  machineName: string;
}

const SENDING_MACHINE = Symbol('sendingMachine');
type PeerRequest = Request & { [SENDING_MACHINE]?: SendingMachine };

const sendingMachine = (req: Request): SendingMachine => {
  const machine = (req as PeerRequest)[SENDING_MACHINE];
  if (!machine) throw new Error('peer route without an identified machine');
  return machine;
};

/**
 * The peer routes (`peerRoutePaths`) behind `identify`, which names the machine the request came
 * from or refuses it. The sender's machine must be that one: a machine cannot speak for another.
 */
const peerRouter = (
  local: LocalPeer,
  identify: (req: Request) => Promise<SendingMachine>,
): Router => {
  const router = Router();
  router.use((req, _res, next) => {
    identify(req)
      .then((machine) => {
        (req as PeerRequest)[SENDING_MACHINE] = machine;
        next();
      })
      .catch(next);
  });
  router.get('/agents', async (req, res) => {
    const { machineId } = sendingMachine(req);
    const body: PeerAgentsResponse = { agents: await local.list({ machineId }) };
    res.json(body);
  });
  router.get('/agents/:id', async (req, res) => {
    const { machineId } = sendingMachine(req);
    const id = parseWith(AgentId, req.params.id);
    const body: PeerAgentResponse = { agent: await local.read(id, { machineId }) };
    res.json(body);
  });
  router.post('/agents/:id/messages', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const { messageId, text, sender, hops } = parseWith(PeerSendInput, req.body);
    const machine = sendingMachine(req);
    if (sender.machineId !== machine.machineId) {
      throw new ApiHttpError('forbidden', 'The sender is not on the machine the request came from');
    }
    const source: PeerMessageSource = {
      agentId: sender.agentId,
      peer: { machineId: machine.machineId, machineName: machine.machineName, title: sender.title },
      hops,
    };
    await local.send(id, { messageId, text }, source);
    res.status(202).end();
  });
  return router;
};

/**
 * Mounted at `/peer` on every instance: the hub's server calling agents here over the link.
 * Nothing else reaches it; the hub does not pass `/api/machines/<id>/peer` through.
 */
export const peerFromHubRouter = (
  local: LocalPeer,
  linked: LinkedRequests,
  hubLink: HubLink,
): Router =>
  peerRouter(local, (req) => {
    const hub = hubLink.hub();
    if (!linked.has(req) || hub === null) {
      return Promise.reject(new ApiHttpError('forbidden', 'Only for this instance’s hub'));
    }
    return Promise.resolve({ machineId: HUB_MACHINE_ID, machineName: hub.displayName });
  });

/**
 * Mounted at `/link/peer` (public, behind `notFromHub`): a paired machine's server calling
 * agents here with its credential, while this hub allows that machine's agents.
 */
export const peerFromMachineRouter = (
  local: LocalPeer,
  registry: MachineRegistry,
  now: () => number = Date.now,
): Router => {
  const throttle = new AddressThrottle(now);
  return peerRouter(local, async (req) => {
    const credential = readBearer(req.get('authorization'));
    const machine = credential === null ? undefined : await registry.findByCredential(credential);
    if (!machine) {
      throttle.check(req.ip);
      throttle.fail(req.ip);
      throw new ApiHttpError('unauthenticated', 'Needs a paired machine’s credential');
    }
    if (!machine.allowAgents) {
      throw new ApiHttpError(
        'peer_not_allowed',
        `This board does not let agents on ${machine.name} reach its agents. Its owner can allow ` +
          'it in Settings → Machines.',
      );
    }
    return { machineId: machine.id, machineName: machine.name };
  });
};
