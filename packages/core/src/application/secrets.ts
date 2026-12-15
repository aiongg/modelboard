import type { ProjectId, SecretMeta, SetSecretInput } from '@modelboard/shared';
import { ConflictError } from '../domain/errors.ts';
import type { SecretCipher } from '../domain/ports.ts';
import type { CoreDeps } from './deps.ts';

/** SQLite and PostgreSQL word a unique violation differently; neither message holds a value. */
const isUniqueViolation = (err: unknown): boolean => {
  const e = err as { code?: unknown; message?: unknown } | null;
  return (
    e?.code === '23505' ||
    e?.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    (typeof e?.message === 'string' && /unique/i.test(e.message))
  );
};

/** Only a process that loaded the master key builds these, so they are not part of `makeUseCases`. */
export const makeSecretUseCases = ({
  repos,
  clock,
  cipher,
}: Pick<CoreDeps, 'repos' | 'clock'> & { cipher: SecretCipher }) => ({
  /** Stores or replaces the secret `id`; a retry with the same input leaves the same state. */
  async set(id: string, input: SetSecretInput): Promise<void> {
    const existing = await repos.secrets.findById(id);
    const now = clock.now();
    try {
      await repos.secrets.upsert({
        id,
        projectId: input.projectId,
        name: input.name,
        kind: input.kind,
        value: cipher.encrypt(input.value, id),
        keyId: cipher.keyId,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictError('secret', id, 'name already used in this scope');
      }
      throw err;
    }
  },

  /** Deletes the secret; nothing happens when it does not exist. */
  remove: (id: string): Promise<void> => repos.secrets.remove(id),

  /** Metadata only. */
  list: (): Promise<SecretMeta[]> => repos.secrets.list(),

  /**
   * The plaintext of `name` in the project, else the global one. Only the API and the host call
   * this; the value never leaves the process in a response or a log.
   */
  async reveal(projectId: ProjectId | null, name: string): Promise<string | undefined> {
    const row =
      (projectId ? await repos.secrets.findByScopeName(projectId, name) : undefined) ??
      (await repos.secrets.findByScopeName(null, name));
    return row && cipher.decrypt(row.value, row.id);
  },
});

export type SecretUseCases = ReturnType<typeof makeSecretUseCases>;
