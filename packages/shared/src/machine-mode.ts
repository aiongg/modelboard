// A leaf module: `api.ts` needs these, and `peer.ts` and `runner.ts` import `api.ts`.
import { z } from 'zod';

/** How a paired machine runs: as a full instance, being moved, or as a runner for the hub's database. */
export const MachineMode = z.enum(['instance', 'moving', 'runner']);
export type MachineMode = z.infer<typeof MachineMode>;

/** What a machine would hand over: counts and its projects, for the owner to see before the move. */
export const RunnerExportPreview = z.object({
  /** The count of migrations the machine has run. */
  schema: z.number().int().nonnegative(),
  /** The outbox seq now; the export carries the seq of its own read. */
  outboxSeq: z.number().int().nonnegative(),
  counts: z.record(z.string(), z.number().int().nonnegative()),
  projects: z.array(
    z.object({
      id: z.string(),
      key: z.string().nullable(),
      path: z.string(),
      /** Normalized git remotes of the folder. */
      remotes: z.array(z.string()),
    }),
  ),
});
export type RunnerExportPreview = z.infer<typeof RunnerExportPreview>;
