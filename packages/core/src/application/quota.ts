import type { QuotaResponse } from '@modelboard/shared';
import type { AccountDir, AccountDirectory, QuotaSource } from '../domain/ports.ts';

/** Plan usage of this computer's accounts; an account whose folder can't be found has no reading. */
export const readQuota = async (
  accounts: AccountDirectory,
  quota: QuotaSource,
): Promise<QuotaResponse> => {
  const list = await accounts.list();
  const dirs = await Promise.all(
    list.map(async (a): Promise<AccountDir> => ({
      name: a.name,
      identity: a.identity,
      configDir: await accounts.configDir(a.name).catch(() => null),
    })),
  );
  return quota.read(dirs);
};
