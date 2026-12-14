/**
 * Single shared formatting module for ALL dates, times, numbers, and money values
 * across the UI, Lightweight Charts, PDF reports, emails, and server logs.
 *
 * Rules:
 * - Always IST (Asia/Kolkata, UTC+05:30, no DST).
 * - Always 12-hour clock with uppercase AM or PM, e.g. "9:15 AM", "3:30 PM", "12:00 AM", "12:00 PM".
 * - With date: "12 Dec 2026, 3:45 PM".
 * - Money: rupee sign (₹) with Indian digit grouping, e.g. "₹1,00,000.00", negative "-₹1,234.50".
 * - Store everything in UTC internally; convert only here for display.
 */

export const IST_OFFSET_MS = 330 * 60 * 1000;

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

interface ISTComponents {
  year: number;
  monthIndex: number; // 0-11
  monthName: string;
  day: number;
  hour24: number;
  hour12: number;
  minute: number;
  second: number;
  period: 'AM' | 'PM';
  dateKey: string; // YYYY-MM-DD
}

export function extractISTComponents(utcMs: number): ISTComponents {
  const shifted = new Date(utcMs + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const monthIndex = shifted.getUTCMonth();
  const day = shifted.getUTCDate();
  const hour24 = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const second = shifted.getUTCSeconds();
  const period: 'AM' | 'PM' = hour24 < 12 ? 'AM' : 'PM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return {
    year,
    monthIndex,
    monthName: SHORT_MONTHS[monthIndex],
    day,
    hour24,
    hour12,
    minute,
    second,
    period,
    dateKey: `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`,
  };
}

/** Format UTC ms as "9:15 AM" or "3:30 PM" (12-hour IST, uppercase AM/PM). */
export function formatTimeIST(
  utcMs: number,
  options: { includeSeconds?: boolean; includeZone?: boolean } = {}
): string {
  if (!Number.isFinite(utcMs)) return '—';
  const c = extractISTComponents(utcMs);
  const base = options.includeSeconds
    ? `${c.hour12}:${pad2(c.minute)}:${pad2(c.second)} ${c.period}`
    : `${c.hour12}:${pad2(c.minute)} ${c.period}`;
  return options.includeZone ? `${base} IST` : base;
}

/** Format UTC ms as "12 Dec 2026". */
export function formatDateIST(utcMs: number): string {
  if (!Number.isFinite(utcMs)) return '—';
  const c = extractISTComponents(utcMs);
  return `${c.day} ${c.monthName} ${c.year}`;
}

/** Format an IST calendar key "YYYY-MM-DD" as "12 Dec 2026". */
export function formatDateKeyIST(dateKey: string): string {
  const m = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateKey;
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (monthIdx < 0 || monthIdx > 11) return dateKey;
  return `${day} ${SHORT_MONTHS[monthIdx]} ${year}`;
}

/** Format a 24-hour "HH:mm" IST config string (e.g. "15:20") as "3:20 PM". */
export function formatClockString12h(hhmm: string): string {
  const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return hhmm;
  const h24 = Number(m[1]);
  const min = Number(m[2]);
  if (h24 < 0 || h24 > 23 || min < 0 || min > 59) return hhmm;
  const period: 'AM' | 'PM' = h24 < 12 ? 'AM' : 'PM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${pad2(min)} ${period}`;
}

/** Format UTC ms as "12 Dec 2026, 3:45 PM" (12-hour IST, uppercase AM/PM). */
export function formatDateTimeIST(
  utcMs: number,
  options: { includeSeconds?: boolean; includeZone?: boolean } = {}
): string {
  if (!Number.isFinite(utcMs)) return '—';
  return `${formatDateIST(utcMs)}, ${formatTimeIST(utcMs, options)}`;
}

/** Lightweight Charts custom tickMarkFormatter (always 12-hour IST, never 24-hour). */
export function formatChartTickIST(
  timeValue: number | string | { year: number; month: number; day: number },
  tickMarkType: number
): string {
  if (typeof timeValue === 'object' && timeValue !== null) {
    const monthName = SHORT_MONTHS[Math.max(0, Math.min(11, timeValue.month - 1))];
    if (tickMarkType === 0) return String(timeValue.year);
    if (tickMarkType === 1) return `${monthName} ${timeValue.year}`;
    return `${timeValue.day} ${monthName}`;
  }
  const utcMs = typeof timeValue === 'number' ? timeValue * 1000 : Date.parse(String(timeValue));
  if (!Number.isFinite(utcMs)) return '';
  const c = extractISTComponents(utcMs);
  // TickMarkType: 0=Year, 1=Month, 2=DayOfMonth, 3=Time, 4=TimeWithSeconds
  if (tickMarkType === 0) return String(c.year);
  if (tickMarkType === 1) return `${c.monthName} ${c.year}`;
  if (tickMarkType === 2) return `${c.day} ${c.monthName}`;
  if (tickMarkType === 4) return `${c.hour12}:${pad2(c.minute)}:${pad2(c.second)} ${c.period}`;
  return `${c.hour12}:${pad2(c.minute)} ${c.period}`;
}

/** Lightweight Charts custom crosshair timeFormatter (always 12-hour IST, never 24-hour). */
export function formatChartCrosshairIST(
  timeValue: number | string | { year: number; month: number; day: number }
): string {
  if (typeof timeValue === 'object' && timeValue !== null) {
    const monthName = SHORT_MONTHS[Math.max(0, Math.min(11, timeValue.month - 1))];
    return `${timeValue.day} ${monthName} ${timeValue.year}`;
  }
  const utcMs = typeof timeValue === 'number' ? timeValue * 1000 : Date.parse(String(timeValue));
  if (!Number.isFinite(utcMs)) return '';
  return formatDateTimeIST(utcMs);
}

/** Apply Indian digit grouping (e.g., 100000 -> "1,00,000", 12345678 -> "1,23,45,678"). */
export function formatIndianDigits(integerStr: string): string {
  const digits = integerStr.replace(/^0+(?=\d)/, '') || '0';
  if (digits.length <= 3) return digits;
  const lastThree = digits.slice(-3);
  const rest = digits.slice(0, -3);
  const groupedRest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${groupedRest},${lastThree}`;
}

/** Format a plain number with Indian digit grouping (no currency symbol). */
export function formatNumberIN(value: number, decimals = 0): string {
  if (!Number.isFinite(value)) return '—';
  const neg = value < 0;
  const absFixed = Math.abs(value).toFixed(decimals);
  const [intPart, decPart] = absFixed.split('.');
  const formatted = formatIndianDigits(intPart) + (decPart !== undefined ? `.${decPart}` : '');
  return neg && Number(absFixed) !== 0 ? `-${formatted}` : formatted;
}

/** Format money in INR with Indian digit grouping: e.g. "₹1,00,000.00" or "-₹1,234.50". */
export function formatINR(
  amount: number,
  options: { decimals?: number; showPlus?: boolean; symbol?: string } = {}
): string {
  const { decimals = 2, showPlus = false, symbol = '₹' } = options;
  if (!Number.isFinite(amount)) return `${symbol}0.00`;
  const rounded = Number(Math.abs(amount).toFixed(decimals));
  const isNegative = amount < 0 && rounded !== 0;
  const isPositive = amount > 0 && rounded !== 0;
  const absFixed = rounded.toFixed(decimals);
  const [intPart, decPart] = absFixed.split('.');
  const grouped = formatIndianDigits(intPart) + (decPart !== undefined ? `.${decPart}` : '');
  if (isNegative) return `-${symbol}${grouped}`;
  if (isPositive && showPlus) return `+${symbol}${grouped}`;
  return `${symbol}${grouped}`;
}

/** Format a signed P&L value with explicit '+' for gains and '-' for losses. */
export function formatSignedINR(amount: number, decimals = 2): string {
  return formatINR(amount, { decimals, showPlus: true });
}

/** Format a percentage value with optional sign (e.g. "+1.25%", "-0.50%"). */
export function formatPercent(value: number, options: { decimals?: number; showPlus?: boolean } = {}): string {
  const { decimals = 2, showPlus = true } = options;
  if (!Number.isFinite(value)) return '0.00%';
  const rounded = Number(Math.abs(value).toFixed(decimals));
  if (rounded === 0) return `${(0).toFixed(decimals)}%`;
  if (value < 0) return `-${rounded.toFixed(decimals)}%`;
  return showPlus ? `+${rounded.toFixed(decimals)}%` : `${rounded.toFixed(decimals)}%`;
}

/** CSS color variable for P&L values: emerald for gains, loss red (#f23645) for losses. */
export function pnlColorVar(amount: number): string {
  if (amount > 0) return 'var(--accent-green-text)';
  if (amount < 0) return 'var(--tv-down)';
  return 'var(--text-secondary)';
}

/** Hex color for P&L values in canvas/PDF/email contexts. */
export function pnlHexColor(amount: number): string {
  if (amount > 0) return '#10b981';
  if (amount < 0) return '#f23645';
  return '#787b86';
}
