import {
  apiPaths,
  ListAccountsResponse,
  ListModelsResponse,
  QuotaResponse,
  SettingsResponse,
  TranscriptRetentionResponse,
} from '@modelboard/shared';
import type { SettingsGateway } from '../ports/settingsGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpSettingsGateway = (http: HttpClient): SettingsGateway => ({
  async getSettings(machine = null) {
    return (await http.on(machine).get(apiPaths.settings(), SettingsResponse)).settings;
  },
  async updateSettings(patch, machine = null) {
    return (await http.on(machine).patch(apiPaths.settings(), patch, SettingsResponse)).settings;
  },
  async listAccounts(machine = null) {
    return (await http.on(machine).get(apiPaths.accounts(), ListAccountsResponse)).accounts;
  },
  async getTranscriptRetention(machine = null) {
    return http.on(machine).get(apiPaths.transcriptRetention(), TranscriptRetentionResponse);
  },
  async listQuota(machine = null) {
    return http.on(machine).get(apiPaths.quota(), QuotaResponse);
  },
  async listModels(machine = null) {
    return (await http.on(machine).get(apiPaths.models(), ListModelsResponse)).models;
  },
});
