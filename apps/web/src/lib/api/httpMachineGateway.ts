import { apiPaths, ListMachinesResponse } from '@modelboard/shared';
import type { MachineGateway } from '../ports/machines.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpMachineGateway = (http: HttpClient): MachineGateway => ({
  async list() {
    return (await http.on(null).get(apiPaths.machines(), ListMachinesResponse)).machines;
  },
});
