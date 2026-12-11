import type { AccountUseCases } from '@modelboard/core';
import type {
  AccountLoginResponse,
  ManagedAccountResponse,
  ManagedAccountsResponse,
} from '@modelboard/shared';
import { AccountName, NewAccountName, SubmitLoginCodeInput } from '@modelboard/shared';
import { Router } from 'express';
import { parseWith } from '../validate.ts';

/**
 * Mounted at /api/claude-accounts: this machine's Claude accounts and signing them in here. The
 * sign-in code reaches only the CLI's stdin; it is never logged or kept.
 */
export const claudeAccountsRouter = (accounts: AccountUseCases): Router => {
  const router = Router();

  router.get('/', async (_req, res) => {
    const response: ManagedAccountsResponse = { accounts: await accounts.list() };
    res.json(response);
  });

  router.put('/:name', async (req, res) => {
    const name = parseWith(NewAccountName, req.params['name']);
    const response: ManagedAccountResponse = { account: await accounts.add(name) };
    res.json(response);
  });

  router.post('/:name/login', async (req, res) => {
    const name = parseWith(AccountName, req.params['name']);
    const response: AccountLoginResponse = { login: await accounts.startLogin(name) };
    res.json(response);
  });

  router.delete('/:name/login', (req, res) => {
    accounts.cancelLogin(parseWith(AccountName, req.params['name']));
    res.status(204).end();
  });

  router.post('/:name/login/code', async (req, res) => {
    const name = parseWith(AccountName, req.params['name']);
    const { code } = parseWith(SubmitLoginCodeInput, req.body);
    const response: AccountLoginResponse = { login: await accounts.submitLoginCode(name, code) };
    res.json(response);
  });

  router.post('/:name/logout', async (req, res) => {
    const name = parseWith(AccountName, req.params['name']);
    const response: ManagedAccountResponse = { account: await accounts.logout(name) };
    res.json(response);
  });

  return router;
};
