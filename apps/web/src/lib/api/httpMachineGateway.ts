import {
  apiPaths,
  CreatePairingCodeResponse,
  HubLinkStatus,
  ListMachinesResponse,
  MachineMovePreview,
  MachineSummary,
} from '@modelboard/shared';
import type { HubLinkGateway, MachineGateway } from '../ports/machines.ts';
import type { HttpClient } from './httpClient.ts';

// `.on(null)`: the hub's list, pairing codes and link are always this instance's, whatever
// machine the shown project lives on.
export const createHttpMachineGateway = (http: HttpClient): MachineGateway => ({
  async list() {
    return (await http.on(null).get(apiPaths.machines(), ListMachinesResponse)).machines;
  },
  async remove(id) {
    await http.on(null).delete(apiPaths.machine(id));
  },
  update(id, input) {
    return http.on(null).patch(apiPaths.machine(id), input, MachineSummary);
  },
  createPairingCode() {
    return http.on(null).post(apiPaths.pairingCodes(), {}, CreatePairingCodeResponse);
  },
  movePreview(id) {
    return http.on(null).get(`${apiPaths.machine(id)}/move/preview`, MachineMovePreview);
  },
  move(id) {
    return http.on(null).post(`${apiPaths.machine(id)}/move`, {}, MachineSummary);
  },
});

export const createHttpHubLinkGateway = (http: HttpClient): HubLinkGateway => ({
  status() {
    return http.on(null).get(apiPaths.hubLink(), HubLinkStatus);
  },
  connect(input) {
    return http.on(null).put(apiPaths.hubLink(), input, HubLinkStatus);
  },
  async disconnect() {
    await http.on(null).delete(apiPaths.hubLink());
  },
});
