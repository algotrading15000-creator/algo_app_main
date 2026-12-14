import type { Candle, Timeframe } from '../shared/types.ts';
import { formatDateKeyIST } from '../shared/format.ts';
import {
  getISTParts,
  isDayTimeframe,
  NSE_OPEN_MINUTES_IST,
} from '../shared/time.ts';

export interface SessionFilteredResult {
  candles: Candle[];
  skippedPartialSessionDate: string | null;
}

/**
 * Pure IST session filter:
 * Regular NSE session runs 9:15 AM to 3:30 PM IST.
 * If loaded history on an intraday timeframe starts mid-session
 * (first candle strictly after 9:15 AM IST), skip that partial first session
 * and begin cleanly at the next 9:15 AM session open.
 */
export function filterStartingPartialSession(
  candles: readonly Candle[],
  timeframe: Timeframe
): SessionFilteredResult {
  if (candles.length === 0 || isDayTimeframe(timeframe)) {
    return { candles: [...candles], skippedPartialSessionDate: null };
  }

  const firstParts = getISTParts(candles[0].timestampUtc);
  if (firstParts.minutesOfDay <= NSE_OPEN_MINUTES_IST) {
    return { candles: [...candles], skippedPartialSessionDate: null };
  }

  const partialDate = firstParts.dateStr;
  let startIdx = 0;
  while (startIdx < candles.length) {
    const p = getISTParts(candles[startIdx].timestampUtc);
    if (p.dateStr !== partialDate) {
      break;
    }
    startIdx += 1;
  }

  if (startIdx >= candles.length) {
    return { candles: [], skippedPartialSessionDate: partialDate };
  }

  return {
    candles: candles.slice(startIdx),
    skippedPartialSessionDate: partialDate,
  };
}

export function getSessionDateIST(timestampUtc: number): string {
  return getISTParts(timestampUtc).dateStr;
}

export function getSessionLabelIST(dateKey: string): string {
  return formatDateKeyIST(dateKey);
}
