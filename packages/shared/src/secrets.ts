import { z } from 'zod';
import { ProjectId } from './ids.ts';
import { Timestamp } from './timestamps.ts';

export const SecretKind = z.enum(['value', 'oauth']);
export type SecretKind = z.infer<typeof SecretKind>;

export const SecretName = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9_.:-]+$/);
export type SecretName = z.infer<typeof SecretName>;

/** A secret to store. `projectId` null makes it global. Length errors never echo `value`. */
export const SetSecretInput = z.object({
  projectId: ProjectId.nullable(),
  name: SecretName,
  kind: SecretKind.default('value'),
  value: z.string().min(1).max(65_536),
});
export type SetSecretInput = z.infer<typeof SetSecretInput>;

/** A secret without its value: the value never leaves the server in a response. */
export const SecretMeta = z.object({
  id: z.uuid(),
  projectId: ProjectId.nullable(),
  name: SecretName,
  kind: SecretKind,
  keyId: z.string(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type SecretMeta = z.infer<typeof SecretMeta>;

export const SecretListResponse = z.object({ secrets: z.array(SecretMeta) });
export type SecretListResponse = z.infer<typeof SecretListResponse>;
