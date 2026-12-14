import type { Candle, NativeTimeframe, Timeframe } from './types.ts';
import {
  addISTCalendarDays,
  formatISTDate,
  getISTParts,
  getSessionBoundsUtc,
  isDayTimeframe,
  isTradingDayIST,
  timeframeToMs,
} from './time.ts';

/**
 * Verified Angel One SmartAPI native intervals:
 * 1m, 3m, 5m, 10m, 15m, 30m, 1h, 1d.
 * Derived timeframes map deterministically to their native base:
 * - Non-native minute timeframes (2m, 45m) -> 1m
 * - Multi-hour timeframes (2h, 3h, 4h) -> 1h
 * - Multi-day timeframes (2d..30d) -> 1d
 */
const NATIVE_SET = new Set<string>(['1m', '3m', '5m', '10m', '15m', '30m', '1h', '1d']);

export function isNativeTimeframe(tf: Timeframe): tf is NativeTimeframe {
  return NATIVE_SET.has(tf);
}

export function getBaseTimeframe(tf: Timeframe): NativeTimeframe {
  if (isNativeTimeframe(tf)) return tf;
  if (tf.endsWith('m')) return '1m';
  if (tf.endsWith('h')) return '1h';
  return '1d';
}

export function getDayBucketSize(tf: Timeframe): number {
  if (!isDayTimeframe(tf)) return 1;
  const n = Number.parseInt(tf.slice(0, -1), 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

export interface AggregatedCandle extends Candle {
  isComplete: boolean;
}

export interface AggregationResult {
  candles: AggregatedCandle[];
  lastBarIncomplete: boolean;
}

export interface AggregateOptions {
  holidayDates?: Set<string>;
  /** Reference UTC time for determining whether the last bar is still forming. Defaults to Date.now(). */
  nowUtc?: number;
}

/**
 * Build a calendar-year-anchored trading day index table (0-based) using NSE holiday dates.
 * Anchoring to the first trading day of each calendar year ensures N-day bar boundaries
 * are identical regardless of which date range was loaded.
 */
function buildYearTradingDayIndexMap(
  year: number,
  holidayDates: Set<string>
): { dateToIndex: Map<string, number>; tradingDays: string[] } {
  const dateToIndex = new Map<string, number>();
  const tradingDays: string[] = [];
  let cursor = `${year}-01-01`;
  const end = `${year}-12-31`;
  let safety = 0;

  while (cursor <= end && safety < 370) {
    safety += 1;
    const { openUtc } = getSessionBoundsUtc(cursor);
    if (isTradingDayIST(openUtc, holidayDates)) {
      dateToIndex.set(cursor, tradingDays.length);
      tradingDays.push(cursor);
    }
    cursor = addISTCalendarDays(cursor, 1);
  }
  return { dateToIndex, tradingDays };
}

/**
 * Aggregate native base candles into any target timeframe:
 * - Intraday buckets (2m, 45m, 2h, 3h, 4h): anchored to 09:15 IST, reset daily,
 *   never cross a day boundary; the last bucket of a day may be shorter.
 * - Multi-day buckets (2D..30D): group N consecutive trading days (skipping weekends
 *   and holidayDates), anchored to the first trading day of each calendar year;
 *   the last bar of a year may be shorter.
 * - OHLCV merge: open = first, high = max, low = min, close = last, volume = sum.
 * - Marks the still-forming last bar as `isComplete: false`.
 */
export function aggregateCandles(
  baseCandles: readonly Candle[],
  targetTimeframe: Timeframe,
  options: AggregateOptions = {}
): AggregationResult {
  const holidayDates = options.holidayDates ?? new Set<string>();
  const nowUtc = options.nowUtc ?? Date.now();

  if (baseCandles.length === 0) {
    return { candles: [], lastBarIncomplete: false };
  }

  // Sort a copy chronologically so OHLC open/close are always exact.
  const sorted = [...baseCandles].sort((a, b) => a.timestampUtc - b.timestampUtc);

  if (isNativeTimeframe(targetTimeframe)) {
    const tfMs = timeframeToMs(targetTimeframe);
    const out: AggregatedCandle[] = sorted.map((c) => {
      const { closeUtc } = getSessionBoundsUtc(formatISTDate(c.timestampUtc));
      const endUtc =
        targetTimeframe === '1d'
          ? closeUtc
          : Math.min(c.timestampUtc + tfMs, closeUtc);
      return {
        ...c,
        isComplete: nowUtc >= endUtc,
      };
    });
    const lastBarIncomplete = out.length > 0 && !out[out.length - 1].isComplete;
    return { candles: out, lastBarIncomplete };
  }

  if (isDayTimeframe(targetTimeframe)) {
    const nDays = getDayBucketSize(targetTimeframe);
    const yearCache = new Map<number, { dateToIndex: Map<string, number>; tradingDays: string[] }>();
    const getYearMap = (year: number) => {
      let cached = yearCache.get(year);
      if (!cached) {
        cached = buildYearTradingDayIndexMap(year, holidayDates);
        yearCache.set(year, cached);
      }
      return cached;
    };

    const buckets = new Map<
      string,
      {
        bucketStartUtc: number;
        bucketEndDate: string;
        candles: Candle[];
      }
    >();

    for (const c of sorted) {
      const parts = getISTParts(c.timestampUtc);
      const { dateToIndex, tradingDays } = getYearMap(parts.year);
      let dayIdx = dateToIndex.get(parts.dateStr);
      // Fallback if a special trading session (e.g. Muhurat/budget Saturday) appears outside weekday map
      if (dayIdx === undefined) {
        let nearest = 0;
        for (let i = 0; i < tradingDays.length; i++) {
          if (tradingDays[i] <= parts.dateStr) nearest = i;
          else break;
        }
        dayIdx = nearest;
      }

      const groupIdx = Math.floor(dayIdx / nDays);
      const groupStartIdx = groupIdx * nDays;
      const groupEndIdx = Math.min(groupStartIdx + nDays - 1, tradingDays.length - 1);
      const groupStartDate = tradingDays[groupStartIdx] ?? parts.dateStr;
      const groupEndDate = tradingDays[groupEndIdx] ?? parts.dateStr;
      const bucketKey = `${parts.year}:${groupIdx}`;

      let bucket = buckets.get(bucketKey);
      if (!bucket) {
        bucket = {
          bucketStartUtc: getSessionBoundsUtc(groupStartDate).openUtc,
          bucketEndDate: groupEndDate,
          candles: [],
        };
        buckets.set(bucketKey, bucket);
      }
      bucket.candles.push(c);
    }

    const ordered = Array.from(buckets.values()).sort(
      (a, b) => a.bucketStartUtc - b.bucketStartUtc
    );

    const out: AggregatedCandle[] = ordered.map((b) => {
      const merged = mergeCandleGroup(b.candles, b.bucketStartUtc, targetTimeframe);
      const { closeUtc } = getSessionBoundsUtc(b.bucketEndDate);
      return {
        ...merged,
        isComplete: nowUtc >= closeUtc,
      };
    });

    const lastBarIncomplete = out.length > 0 && !out[out.length - 1].isComplete;
    return { candles: out, lastBarIncomplete };
  }

  // Intraday aggregation (2m, 45m, 2h, 3h, 4h): anchored to 09:15 IST, reset daily, never cross day boundary.
  const bucketMs = timeframeToMs(targetTimeframe);
  const buckets = new Map<
    string,
    {
      bucketStartUtc: number;
      bucketEndUtc: number;
      candles: Candle[];
    }
  >();

  for (const c of sorted) {
    const dateStr = formatISTDate(c.timestampUtc);
    const { openUtc, closeUtc } = getSessionBoundsUtc(dateStr);
    if (c.timestampUtc < openUtc || c.timestampUtc >= closeUtc) continue;

    const bucketIdx = Math.floor((c.timestampUtc - openUtc) / bucketMs);
    const bucketStartUtc = openUtc + bucketIdx * bucketMs;
    const bucketEndUtc = Math.min(bucketStartUtc + bucketMs, closeUtc);
    const key = `${dateStr}:${bucketIdx}`;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { bucketStartUtc, bucketEndUtc, candles: [] };
      buckets.set(key, bucket);
    }
    bucket.candles.push(c);
  }

  const ordered = Array.from(buckets.values()).sort(
    (a, b) => a.bucketStartUtc - b.bucketStartUtc
  );

  const out: AggregatedCandle[] = ordered.map((b) => {
    const merged = mergeCandleGroup(b.candles, b.bucketStartUtc, targetTimeframe);
    return {
      ...merged,
      isComplete: nowUtc >= b.bucketEndUtc,
    };
  });

  const lastBarIncomplete = out.length > 0 && !out[out.length - 1].isComplete;
  return { candles: out, lastBarIncomplete };
}

function mergeCandleGroup(
  group: readonly Candle[],
  timestampUtc: number,
  timeframe: Timeframe
): Candle {
  const first = group[0];
  const last = group[group.length - 1];
  let high = -Infinity;
  let low = Infinity;
  let volume = 0;

  for (const c of group) {
    if (c.high > high) high = c.high;
    if (c.low < low) low = c.low;
    volume += c.volume;
  }

  return {
    token: first.token,
    exchange: first.exchange,
    timeframe,
    timestampUtc,
    open: first.open,
    high,
    low,
    close: last.close,
    volume: Number(volume.toFixed(4)),
  };
}
