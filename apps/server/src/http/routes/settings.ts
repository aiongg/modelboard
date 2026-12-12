import type { SettingsUseCases } from '@modelboard/core';
import type {
  ListAccountsResponse,
  ListModelsResponse,
  QuotaResponse,
  SettingsResponse,
  TranscriptRetentionResponse,
} from '@modelboard/shared';
import { UpdateSettingsPatch } from '@modelboard/shared';
import { Router } from 'express';
import type { AgentHostClient } from '../../agent-host/client.ts';
import { parseWith } from '../validate.ts';

/** Mounted at /api: serves /settings, /accounts, /quota and /models. */
export const settingsRouter = (settings: SettingsUseCases, host: AgentHostClient): Router => {
  const router = Router();

  router.get('/settings', async (_req, res) => {
    const response: SettingsResponse = { settings: await settings.getSettings() };
    res.json(response);
  });

  router.patch('/settings', async (req, res) => {
    const patch = parseWith(UpdateSettingsPatch, req.body);
    const response: SettingsResponse = { settings: await settings.updateSettings(patch) };
    res.json(response);
  });

  router.get('/accounts', async (_req, res) => {
    const response: ListAccountsResponse = { accounts: await settings.listAccounts() };
    res.json(response);
  });

  router.get('/quota', async (_req, res) => {
    const response: QuotaResponse = await settings.listQuota();
    res.json(response);
  });

  router.get('/models', async (_req, res) => {
    const response: ListModelsResponse = { models: await host.listModels() };
    res.json(response);
  });

  router.get('/transcript-retention', async (_req, res) => {
    const response: TranscriptRetentionResponse = await host.transcriptRetention();
    res.json(response);
  });

  return router;
};
