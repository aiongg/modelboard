import {
  apiPaths,
  ListAccountsResponse,
  ListModelsResponse,
  SettingsResponse,
} from '@modelboard/shared';
import type { SettingsGateway } from '../ports/settingsGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpSettingsGateway = (http: HttpClient): SettingsGateway => ({
  async getSettings(machine = null) {
    return (await http.on(machine).get(apiPaths.settings(), SettingsResponse)).settings;
  },
  async updateSettings(patch) {
    return (await http.patch(apiPaths.settings(), patch, SettingsResponse)).settings;
  },
  async listAccounts(machine = null) {
    return (await http.on(machine).get(apiPaths.accounts(), ListAccountsResponse)).accounts;
  },
  async listModels(machine = null) {
    return (await http.on(machine).get(apiPaths.models(), ListModelsResponse)).models;
  },
});
