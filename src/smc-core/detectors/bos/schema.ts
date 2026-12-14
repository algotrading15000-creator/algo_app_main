import { z } from 'zod';

export const BosParamsSchema = z.object({
  breakByWick: z.boolean().default(false),
  minBreakDistance: z.number().min(0).max(100000).default(0),
  resetEachSession: z.boolean().default(true),
});

export type BosParams = z.infer<typeof BosParamsSchema>;

export const DEFAULT_BOS_PARAMS: BosParams = BosParamsSchema.parse({});
