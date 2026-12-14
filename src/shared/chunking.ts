import type { NativeTimeframe, Timeframe } from './types.ts';
import { formatSmartApiIST, MS_PER_DAY, MS_PER_MINUTE } from './time.ts';
import { getBaseTimeframe } from './aggregation.ts';

/**
 * Maximum calendar days per Angel One SmartAPI `getCandleData` request.
 * Verified against Angel One SmartAPI historical data documentation:
 * - ONE_MINUTE: 30 days (also capped at 8,000 records per response; we use 25 days to stay safely below 8,000 bars)
 * - THREE_MINUTE: 60 days
 * - FIVE_MINUTE: 100 days
 * - TEN_MINUTE: 100 days
 * - FIFTEEN_MINUTE: 200 days
 * - THIRTY_MINUTE: 200 days
 * - ONE_HOUR: 400 days
 * - ONE_DAY: 2000 days
 */
export const SMARTAPI_MAX_DAYS_PER_REQUEST: Record<NativeTimeframe, number> = {
  '1m': 30,
  '3m': 60,
  '5m': 100,
  '10m': 100,
  '15m': 200,
  '30m': 200,
  '1h': 400,
  '1d': 2000,
};

/** Safe effective chunk size in calendar days per request. */
export const SAFE_CHUNK_DAYS: Record<NativeTimeframe, number> = {
  '1m': 25, // Keeps trading bars safely under Angel One's 8,000-record response cap
  '3m': 60,
  '5m': 100,
  '10m': 100,
  '15m': 200,
  '30m': 200,
  '1h': 400,
  '1d': 2000,
};

export interface DateChunk {
  fromUtc: number;
  toUtc: number;
  fromIst: string;
  toIst: string;
}

/**
 * Split a [fromUtc, toUtc] range into non-overlapping chunks that comply with
 * Angel One SmartAPI per-request date-range limits.
 */
export function chunkDateRange(
  fromUtc: number,
  toUtc: number,
  timeframe: Timeframe,
  maxDaysOverride?: number
): DateChunk[] {
  if (!Number.isFinite(fromUtc) || !Number.isFinite(toUtc)) {
    throw new Error('Invalid date range timestamps');
  }
  if (fromUtc > toUtc) {
    throw new Error('fromUtc must be less than or equal to toUtc');
  }

  const maxDays = maxDaysOverride ?? SAFE_CHUNK_DAYS[getBaseTimeframe(timeframe)];
  if (maxDays <= 0) {
    throw new Error('maxDays must be positive');
  }

  const maxSpanMs = maxDays * MS_PER_DAY;
  const chunks: DateChunk[] = [];
  let cursor = fromUtc;

  while (cursor <= toUtc) {
    const candidateEnd = cursor + maxSpanMs;
    const chunkEnd = Math.min(candidateEnd, toUtc);

    chunks.push({
      fromUtc: cursor,
      toUtc: chunkEnd,
      fromIst: formatSmartApiIST(cursor),
      toIst: formatSmartApiIST(chunkEnd),
    });

    if (chunkEnd >= toUtc) {
      break;
    }
    // Step 1 minute forward so adjacent SmartAPI IST windows do not duplicate the boundary minute.
    cursor = chunkEnd + MS_PER_MINUTE;
  }

  return chunks;
}
