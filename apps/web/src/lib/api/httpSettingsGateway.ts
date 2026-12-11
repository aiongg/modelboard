import {
  apiPaths,
  ListAccountsResponse,
  ListModelsResponse,
  SettingsResponse,
  TranscriptRetentionResponse,
} from '@modelboard/shared';
import type { SettingsGateway } from '../ports/settingsGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpSettingsGateway = (http: HttpClient): SettingsGateway => ({
  async getSettings() {
    return (await http.get(apiPaths.settings(), SettingsResponse)).settings;
  },
  async updateSettings(patch) {
    return (await http.patch(apiPaths.settings(), patch, SettingsResponse)).settings;
  },
  async listAccounts() {
    return (await http.get(apiPaths.accounts(), ListAccountsResponse)).accounts;
  },
  async getTranscriptRetention() {
    return http.get(apiPaths.transcriptRetention(), TranscriptRetentionResponse);
  },
  async listModels() {
    return (await http.get(apiPaths.models(), ListModelsResponse)).models;
  },
});
