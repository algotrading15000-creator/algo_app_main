import { z } from 'zod';

export const SwingParamsSchema = z.object({
  method: z.literal('fractal').default('fractal'),
  leftBars: z.number().int().min(1).max(20).default(2),
  rightBars: z.number().int().min(1).max(20).default(2),
  allowSessionStartEdge: z.boolean().default(true),
  resetEachSession: z.boolean().default(true),
  equalityTolerancePoints: z.number().min(0).max(100000).default(0),
});

export type SwingParams = z.infer<typeof SwingParamsSchema>;

export const DEFAULT_SWING_PARAMS: SwingParams = SwingParamsSchema.parse({});
