import type { NativeTimeframe, Timeframe } from './types.ts';
import { formatDateTimeIST, formatTimeIST } from './format.ts';

/** IST is UTC+05:30 with no daylight saving time. */
export const IST_OFFSET_MS = 330 * 60 * 1000;
export const MS_PER_MINUTE = 60 * 1000;
export const MS_PER_HOUR = 60 * MS_PER_MINUTE;
export const MS_PER_DAY = 24 * MS_PER_HOUR;

/** Regular NSE equity/index/futures session in IST minutes since midnight. */
export const NSE_OPEN_MINUTES_IST = 9 * 60 + 15; // 09:15 IST
export const NSE_CLOSE_MINUTES_IST = 15 * 60 + 30; // 15:30 IST
export const NSE_SESSION_DURATION_MS =
  (NSE_CLOSE_MINUTES_IST - NSE_OPEN_MINUTES_IST) * MS_PER_MINUTE; // 375 minutes

export function isDayTimeframe(tf: Timeframe): boolean {
  return tf.endsWith('d');
}

export function timeframeToMinutes(tf: Timeframe): number {
  switch (tf) {
    case '1m': return 1;
    case '2m': return 2;
    case '3m': return 3;
    case '5m': return 5;
    case '10m': return 10;
    case '15m': return 15;
    case '30m': return 30;
    case '45m': return 45;
    case '1h': return 60;
    case '2h': return 120;
    case '3h': return 180;
    case '4h': return 240;
    case '1d': return 1440;
    case '2d': return 2 * 1440;
    case '3d': return 3 * 1440;
    case '5d': return 5 * 1440;
    case '10d': return 10 * 1440;
    case '15d': return 15 * 1440;
    case '30d': return 30 * 1440;
  }
}

export function timeframeToMs(tf: Timeframe): number {
  return timeframeToMinutes(tf) * MS_PER_MINUTE;
}

export function formatTimeframeLabel(tf: Timeframe): string {
  return isDayTimeframe(tf) ? tf.toUpperCase() : tf;
}

/**
 * Verified Angel One SmartAPI native `getCandleData` intervals:
 * ONE_MINUTE, THREE_MINUTE, FIVE_MINUTE, TEN_MINUTE, FIFTEEN_MINUTE,
 * THIRTY_MINUTE, ONE_HOUR, ONE_DAY.
 */
export function timeframeToSmartApiInterval(tf: NativeTimeframe): string {
  switch (tf) {
    case '1m': return 'ONE_MINUTE';
    case '3m': return 'THREE_MINUTE';
    case '5m': return 'FIVE_MINUTE';
    case '10m': return 'TEN_MINUTE';
    case '15m': return 'FIFTEEN_MINUTE';
    case '30m': return 'THIRTY_MINUTE';
    case '1h': return 'ONE_HOUR';
    case '1d': return 'ONE_DAY';
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Break a UTC epoch timestamp into IST calendar parts. */
export function getISTParts(utcMs: number): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dayOfWeek: number; // 0=Sun, 6=Sat
  dateStr: string; // YYYY-MM-DD
  minutesOfDay: number;
} {
  const shifted = new Date(utcMs + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const second = shifted.getUTCSeconds();
  const dayOfWeek = shifted.getUTCDay();
  const dateStr = `${year}-${pad2(month)}-${pad2(day)}`;
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dayOfWeek,
    dateStr,
    minutesOfDay: hour * 60 + minute,
  };
}

/** Format a UTC ms timestamp as YYYY-MM-DD in IST. */
export function formatISTDate(utcMs: number): string {
  return getISTParts(utcMs).dateStr;
}

/** Format a UTC ms timestamp as human-readable 12-hour IST string (e.g. "12 Dec 2026, 3:45 PM"). */
export function formatIST(
  utcMs: number,
  options: { includeSeconds?: boolean; includeDate?: boolean } = {}
): string {
  const { includeSeconds = true, includeDate = true } = options;
  if (includeDate) {
    return formatDateTimeIST(utcMs, { includeSeconds, includeZone: true });
  }
  return formatTimeIST(utcMs, { includeSeconds, includeZone: true });
}

/** Format UTC ms into SmartAPI historical request string "YYYY-MM-DD HH:mm" (IST). */
export function formatSmartApiIST(utcMs: number): string {
  const p = getISTParts(utcMs);
  return `${p.dateStr} ${pad2(p.hour)}:${pad2(p.minute)}`;
}

/** Convert an IST date string "YYYY-MM-DD" and time (HH, mm) to UTC ms. */
export function istDateTimeToUtcMs(
  dateStr: string,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0
): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Date.UTC(y, m - 1, d, hour, minute, second, ms) - IST_OFFSET_MS;
}

/** Get the UTC epoch ms bounds of the NSE regular session (09:15 to 15:30 IST) for a date. */
export function getSessionBoundsUtc(istDateStr: string): {
  openUtc: number;
  closeUtc: number;
} {
  return {
    openUtc: istDateTimeToUtcMs(istDateStr, 9, 15, 0, 0),
    closeUtc: istDateTimeToUtcMs(istDateStr, 15, 30, 0, 0),
  };
}

export function isWeekendIST(utcMs: number): boolean {
  const dow = getISTParts(utcMs).dayOfWeek;
  return dow === 0 || dow === 6;
}

export function isHolidayIST(utcMs: number, holidayDates: Set<string>): boolean {
  return holidayDates.has(formatISTDate(utcMs));
}

export function isTradingDayIST(utcMs: number, holidayDates: Set<string>): boolean {
  return !isWeekendIST(utcMs) && !isHolidayIST(utcMs, holidayDates);
}

/** True if timestamp is strictly within regular NSE trading hours [09:15, 15:30) IST on a trading day. */
export function isMarketOpenIST(utcMs: number, holidayDates: Set<string>): boolean {
  if (!isTradingDayIST(utcMs, holidayDates)) return false;
  const { minutesOfDay } = getISTParts(utcMs);
  return minutesOfDay >= NSE_OPEN_MINUTES_IST && minutesOfDay < NSE_CLOSE_MINUTES_IST;
}

/** Advance an IST date string (YYYY-MM-DD) by `days` calendar days. */
export function addISTCalendarDays(dateStr: string, days: number): string {
  const baseUtc = istDateTimeToUtcMs(dateStr, 12, 0, 0, 0);
  return formatISTDate(baseUtc + days * MS_PER_DAY);
}

/**
 * Align a timestamp inside an NSE session to its candle bucket start (UTC ms),
 * anchored to the 09:15 IST session open.
 * Returns null if timestamp is outside [09:15, 15:30) IST.
 */
export function alignToCandleStartUtc(
  utcMs: number,
  timeframe: Timeframe
): number | null {
  const parts = getISTParts(utcMs);
  const { openUtc, closeUtc } = getSessionBoundsUtc(parts.dateStr);

  if (timeframe === '1d') {
    if (utcMs < openUtc || utcMs > closeUtc) return null;
    return openUtc;
  }

  if (utcMs < openUtc || utcMs >= closeUtc) {
    return null;
  }

  const tfMs = timeframeToMs(timeframe);
  const offset = utcMs - openUtc;
  const bucketIndex = Math.floor(offset / tfMs);
  return openUtc + bucketIndex * tfMs;
}

/**
 * Generate all expected candle start UTC timestamps within an NSE regular session
 * for a given IST date and timeframe.
 */
export function getExpectedSessionSlotsUtc(
  istDateStr: string,
  timeframe: Timeframe
): number[] {
  const { openUtc, closeUtc } = getSessionBoundsUtc(istDateStr);
  if (timeframe === '1d') {
    return [openUtc];
  }
  const tfMs = timeframeToMs(timeframe);
  const slots: number[] = [];
  for (let ts = openUtc; ts < closeUtc; ts += tfMs) {
    slots.push(ts);
  }
  return slots;
}

/** Parse Angel One historical candle timestamp string into UTC epoch ms. */
export function parseAngelTimestampToUtc(raw: string): number {
  const trimmed = raw.trim();
  // SmartAPI returns ISO timestamps like "2024-01-15T09:15:00+05:30" or sometimes without offset.
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(trimmed)) {
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) return parsed;
  }
  // If offset is omitted, Angel One timestamps are in IST.
  const match = trimmed.match(
    /^(\d{4}-\d{2}-\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?/
  );
  if (match) {
    return istDateTimeToUtcMs(
      match[1],
      Number(match[2]),
      Number(match[3]),
      Number(match[4] ?? '0')
    );
  }
  const fallback = Date.parse(trimmed);
  if (Number.isNaN(fallback)) {
    throw new Error(`Unable to parse candle timestamp: "${raw}"`);
  }
  return fallback;
}
