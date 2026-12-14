import type { Candle } from '../../shared/types.ts';
import type { DrawingPoint, ScreenPoint } from '../../shared/drawingTypes.ts';

/**
 * Minimal adapter over Lightweight Charts TimeScale + Series APIs so coordinate
 * math stays pure and unit-testable with zero browser dependencies.
 *
 * Includes optional logical-index converters so screen <-> price/time conversions
 * keep working smoothly in the empty area right of the last candle (or left of the first).
 */
export interface CoordinateAdapter {
  timeToX(timeSec: number): number | null;
  priceToY(price: number): number | null;
  xToTime(x: number): number | null;
  yToPrice(y: number): number | null;
  logicalToX?(logical: number): number | null;
  xToLogical?(x: number): number | null;
}

/** Find the index of the candle whose timestamp is closest to targetTimeSec (O(log N)). */
export function findNearestCandleIndex(candles: readonly Candle[], targetTimeSec: number): number {
  if (candles.length === 0) return -1;
  const targetMs = targetTimeSec * 1000;
  let lo = 0;
  let hi = candles.length - 1;

  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].timestampUtc < targetMs) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  if (lo > 0) {
    const prevDiff = Math.abs(candles[lo - 1].timestampUtc - targetMs);
    const currDiff = Math.abs(candles[lo].timestampUtc - targetMs);
    if (prevDiff <= currDiff) return lo - 1;
  }
  return lo;
}

/** Estimate bar spacing in seconds from the tail of the candle array (used for extrapolation). */
export function estimateBarIntervalSec(candles: readonly Candle[]): number {
  if (candles.length < 2) return 300;
  // Use median of up to last 10 non-zero intervals to ignore overnight/weekend gaps.
  const diffs: number[] = [];
  const start = Math.max(1, candles.length - 12);
  for (let i = start; i < candles.length; i++) {
    const d = Math.round((candles[i].timestampUtc - candles[i - 1].timestampUtc) / 1000);
    if (d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return 300;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)];
}

/** Snap an arbitrary UTC epoch seconds value to the nearest candle timestamp inside bounds. */
export function snapTimeToNearestCandle(
  candles: readonly Candle[],
  timeSec: number
): number {
  if (candles.length === 0) return Math.round(timeSec);
  const firstSec = Math.floor(candles[0].timestampUtc / 1000);
  const lastSec = Math.floor(candles[candles.length - 1].timestampUtc / 1000);
  const stepSec = estimateBarIntervalSec(candles);

  // If beyond the last candle or before the first candle, extrapolate onto virtual bar slots.
  if (timeSec > lastSec) {
    const barsAhead = Math.round((timeSec - lastSec) / stepSec);
    return lastSec + barsAhead * stepSec;
  }
  if (timeSec < firstSec) {
    const barsBack = Math.round((firstSec - timeSec) / stepSec);
    return firstSec - barsBack * stepSec;
  }

  const idx = findNearestCandleIndex(candles, timeSec);
  if (idx < 0) return Math.round(timeSec);
  return Math.floor(candles[idx].timestampUtc / 1000);
}

/** Convert a Lightweight Charts logical bar index into UTC epoch seconds (extrapolating beyond bounds). */
export function logicalToTimeSec(
  logical: number,
  candles: readonly Candle[]
): number | null {
  if (candles.length === 0) return null;
  const rounded = Math.round(logical);
  if (rounded >= 0 && rounded < candles.length) {
    return Math.floor(candles[rounded].timestampUtc / 1000);
  }
  const stepSec = estimateBarIntervalSec(candles);
  if (rounded < 0) {
    const firstSec = Math.floor(candles[0].timestampUtc / 1000);
    return firstSec + rounded * stepSec;
  }
  const lastIdx = candles.length - 1;
  const lastSec = Math.floor(candles[lastIdx].timestampUtc / 1000);
  return lastSec + (rounded - lastIdx) * stepSec;
}

/** Convert a UTC epoch seconds timestamp into a Lightweight Charts logical bar index (extrapolating beyond bounds). */
export function timeSecToLogical(
  timeSec: number,
  candles: readonly Candle[]
): number | null {
  if (candles.length === 0) return null;
  const firstSec = Math.floor(candles[0].timestampUtc / 1000);
  const lastIdx = candles.length - 1;
  const lastSec = Math.floor(candles[lastIdx].timestampUtc / 1000);
  const stepSec = estimateBarIntervalSec(candles);

  if (timeSec > lastSec) {
    return lastIdx + (timeSec - lastSec) / stepSec;
  }
  if (timeSec < firstSec) {
    return (timeSec - firstSec) / stepSec;
  }
  return findNearestCandleIndex(candles, timeSec);
}

/** Count signed number of bars between two timestamps using sorted candles + extrapolation. */
export function countBarsBetween(
  candles: readonly Candle[],
  startTimeSec: number,
  endTimeSec: number
): number {
  if (candles.length === 0) return 0;
  const l0 = timeSecToLogical(startTimeSec, candles);
  const l1 = timeSecToLogical(endTimeSec, candles);
  if (l0 === null || l1 === null) return 0;
  return Math.round(l1 - l0);
}

/** Convert a chart-space (timeSec, price) point to screen pixels, supporting extrapolated future/past bars. */
export function pointToScreen(
  point: DrawingPoint,
  adapter: CoordinateAdapter,
  candles?: readonly Candle[]
): ScreenPoint | null {
  let x = adapter.timeToX(point.timeSec);
  if (x === null && candles && candles.length > 0) {
    // Try logical coordinate extrapolation first so points in empty right/left space still render cleanly.
    if (adapter.logicalToX) {
      const logical = timeSecToLogical(point.timeSec, candles);
      if (logical !== null) {
        x = adapter.logicalToX(logical);
      }
    }
    if (x === null) {
      const snapped = snapTimeToNearestCandle(candles, point.timeSec);
      x = adapter.timeToX(snapped);
    }
  }
  const y = adapter.priceToY(point.price);
  if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }
  return { x, y };
}

/**
 * Convert a screen pixel position (x, y) to chart-space (timeSec, price).
 * Falls back to logical index extrapolation when `x` lies in the empty area
 * right of the last candle (or left of the first candle) so drawing tools never freeze.
 */
export function screenToPoint(
  screen: ScreenPoint,
  adapter: CoordinateAdapter,
  candles?: readonly Candle[],
  snapTime = true
): DrawingPoint | null {
  const rawPrice = adapter.yToPrice(screen.y);
  if (rawPrice === null || !Number.isFinite(rawPrice)) {
    return null;
  }

  let rawTime: number | null = adapter.xToTime(screen.x);

  if (rawTime === null && adapter.xToLogical && candles && candles.length > 0) {
    const logical = adapter.xToLogical(screen.x);
    if (logical !== null && Number.isFinite(logical)) {
      rawTime = logicalToTimeSec(logical, candles);
    }
  }

  if (rawTime === null || !Number.isFinite(rawTime)) {
    return null;
  }

  const timeSec =
    snapTime && candles && candles.length > 0
      ? snapTimeToNearestCandle(candles, rawTime)
      : Math.round(rawTime);

  return {
    timeSec,
    price: Number(rawPrice.toFixed(2)),
  };
}

/**
 * Magnet mode: snap a chart-space point's price to the closest OHLC value
 * (open, high, low, or close) of the candle nearest to `point.timeSec`.
 */
export function applyMagnetSnap(
  point: DrawingPoint,
  candles: readonly Candle[],
  adapter?: CoordinateAdapter,
  maxDistancePx = 28
): DrawingPoint {
  if (candles.length === 0) return point;

  const firstSec = Math.floor(candles[0].timestampUtc / 1000);
  const lastSec = Math.floor(candles[candles.length - 1].timestampUtc / 1000);
  // Outside candle data range (empty right/left whitespace), keep extrapolated time without snapping price.
  if (point.timeSec < firstSec || point.timeSec > lastSec) {
    return point;
  }

  const idx = findNearestCandleIndex(candles, point.timeSec);
  if (idx < 0) return point;

  const bar = candles[idx];
  const candidates = [bar.open, bar.high, bar.low, bar.close];
  let bestPrice = point.price;
  let bestDiff = Infinity;

  if (adapter) {
    const pointerY = adapter.priceToY(point.price);
    if (pointerY !== null) {
      for (const c of candidates) {
        const cy = adapter.priceToY(c);
        if (cy === null) continue;
        const d = Math.abs(cy - pointerY);
        if (d < bestDiff) {
          bestDiff = d;
          bestPrice = c;
        }
      }
      if (bestDiff > maxDistancePx) {
        return { timeSec: Math.floor(bar.timestampUtc / 1000), price: point.price };
      }
    }
  } else {
    for (const c of candidates) {
      const d = Math.abs(c - point.price);
      if (d < bestDiff) {
        bestDiff = d;
        bestPrice = c;
      }
    }
  }

  return {
    timeSec: Math.floor(bar.timestampUtc / 1000),
    price: Number(bestPrice.toFixed(2)),
  };
}

/** Format a duration in seconds compactly for Date Range measurements. */
export function formatDurationCompact(seconds: number): string {
  const abs = Math.abs(Math.round(seconds));
  if (abs < 60) return `${abs}s`;
  const mins = Math.floor(abs / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}
