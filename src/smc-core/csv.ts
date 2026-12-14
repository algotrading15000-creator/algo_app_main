import type { Candle } from '../shared/types.ts';
import type { SmcDetection, SmcDirection } from './types.ts';
import { formatDateKeyIST, formatDateTimeIST } from '../shared/format.ts';
import { istDateTimeToUtcMs } from '../shared/time.ts';

export type CsvLabelType = 'HH' | 'HL' | 'LH' | 'LL' | 'EQH' | 'EQL' | 'BOS';

export interface UserLabelRow {
  rowNumber: number;
  rawTimestamp: string;
  timestampUtc: number;
  dateIst: string;
  type: CsvLabelType;
  direction: SmcDirection;
  price: number;
}

export interface LabelCompareMetrics {
  key: string;
  expected: number;
  detected: number;
  matched: number;
  precision: number; // 0..1
  recall: number; // 0..1
}

export interface LabelComparisonResult {
  toleranceCandles: number;
  totalExpected: number;
  totalDetected: number;
  totalMatched: number;
  parseErrors: string[];
  byType: LabelCompareMetrics[];
  byDay: LabelCompareMetrics[];
  missedLabels: UserLabelRow[];
  extraDetections: SmcDetection[];
  matchedPairs: { label: UserLabelRow; detection: SmcDetection; candleDelta: number }[];
}

const VALID_TYPES = new Set<CsvLabelType>(['HH', 'HL', 'LH', 'LL', 'EQH', 'EQL', 'BOS']);

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Parses timestamps in either:
 * - ISO format with offset, e.g. "2026-12-13T09:15:00+05:30" or "2026-12-13T03:45:00Z"
 * - 12-hour IST display format, e.g. "13 Dec 2026, 9:15 AM" (optional seconds / IST suffix)
 */
export function parseIstTimestampInput(raw: string): number | null {
  const s = raw.trim().replace(/^"|"$/g, '').trim();
  if (!s) return null;

  // ISO with timezone offset or Z
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const ms = Date.parse(s);
    return Number.isFinite(ms) ? ms : null;
  }

  // "13 Dec 2026, 9:15 AM" or "13 Dec 2026, 9:15:00 AM IST"
  const humanMatch = s.match(
    /^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)(?:\s+IST)?$/i
  );
  if (humanMatch) {
    const day = Number(humanMatch[1]);
    const month = MONTHS[humanMatch[2].toLowerCase()];
    const year = Number(humanMatch[3]);
    let hour = Number(humanMatch[4]);
    const minute = Number(humanMatch[5]);
    const second = Number(humanMatch[6] ?? '0');
    const period = humanMatch[7].toUpperCase();
    if (!month || day < 1 || day > 31 || hour < 1 || hour > 12 || minute > 59 || second > 59) {
      return null;
    }
    if (period === 'AM') {
      if (hour === 12) hour = 0;
    } else if (hour !== 12) {
      hour += 12;
    }
    const dateKey = `${year}-${pad2(month)}-${pad2(day)}`;
    return istDateTimeToUtcMs(dateKey, hour, minute, second, 0);
  }

  return null;
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

export function parseUserLabelsCsv(csvText: string): {
  rows: UserLabelRow[];
  errors: string[];
} {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const rows: UserLabelRow[] = [];
  const errors: string[] = [];

  if (lines.length === 0) {
    return { rows, errors: ['CSV is empty.'] };
  }

  const startIdx = lines[0].toLowerCase().includes('timestamp') ? 1 : 0;
  for (let i = startIdx; i < lines.length; i += 1) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length < 4) {
      errors.push(`Row ${i + 1}: expected 4 columns (timestamp_ist,type,direction,price).`);
      continue;
    }
    const [rawTs, rawType, rawDir, rawPrice] = cols;
    const timestampUtc = parseIstTimestampInput(rawTs);
    if (timestampUtc === null) {
      errors.push(`Row ${i + 1}: invalid timestamp_ist "${rawTs}".`);
      continue;
    }
    const type = rawType.toUpperCase() as CsvLabelType;
    if (!VALID_TYPES.has(type)) {
      errors.push(
        `Row ${i + 1}: invalid type "${rawType}" (allowed: HH, HL, LH, LL, EQH, EQL, BOS).`
      );
      continue;
    }
    const dirNorm = rawDir.toLowerCase();
    const direction: SmcDirection =
      dirNorm === 'bullish' || dirNorm === 'up'
        ? 'bullish'
        : dirNorm === 'bearish' || dirNorm === 'down'
          ? 'bearish'
          : 'neutral';
    const price = Number(rawPrice);
    if (!Number.isFinite(price)) {
      errors.push(`Row ${i + 1}: invalid price "${rawPrice}".`);
      continue;
    }
    const formatted = formatDateTimeIST(timestampUtc);
    const dateKeyMatch = new Date(timestampUtc + 330 * 60 * 1000).toISOString().slice(0, 10);
    rows.push({
      rowNumber: i + 1,
      rawTimestamp: formatted,
      timestampUtc,
      dateIst: dateKeyMatch,
      type,
      direction,
      price,
    });
  }

  return { rows, errors };
}

function findNearestCandleIndex(candles: readonly Candle[], timestampUtc: number): number {
  if (candles.length === 0) return -1;
  let lo = 0;
  let hi = candles.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].timestampUtc < timestampUtc) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo > 0) {
    const dPrev = Math.abs(candles[lo - 1].timestampUtc - timestampUtc);
    const dCur = Math.abs(candles[lo].timestampUtc - timestampUtc);
    if (dPrev < dCur) return lo - 1;
  }
  return lo;
}

/**
 * Compare user-imported CSV labels against engine detections within `K` candles.
 * - For swings (HH, HL, LH, LL, EQH, EQL): compare against `formingTime` (the swing candle).
 * - For BOS: compare against `confirmedTime` (the breaking candle).
 */
export function compareDetectionsWithCsv(
  candles: readonly Candle[],
  detections: readonly SmcDetection[],
  csvText: string,
  toleranceCandles = 1
): LabelComparisonResult {
  const { rows: labels, errors: parseErrors } = parseUserLabelsCsv(csvText);
  const K = Math.max(0, Math.floor(toleranceCandles));

  const comparableDetections = detections.filter((d) =>
    VALID_TYPES.has(d.type as CsvLabelType)
  );

  const detIndices = comparableDetections.map((d) =>
    findNearestCandleIndex(candles, d.type === 'BOS' ? d.confirmedTime : d.formingTime)
  );
  const labelIndices = labels.map((l) => findNearestCandleIndex(candles, l.timestampUtc));

  const usedDetections = new Set<number>();
  const matchedPairs: LabelComparisonResult['matchedPairs'] = [];
  const missedLabels: UserLabelRow[] = [];

  for (let li = 0; li < labels.length; li += 1) {
    const lbl = labels[li];
    const lblIdx = labelIndices[li];
    let bestDi = -1;
    let bestDelta = Infinity;

    for (let di = 0; di < comparableDetections.length; di += 1) {
      if (usedDetections.has(di)) continue;
      const det = comparableDetections[di];
      if (det.type !== lbl.type) continue;
      if (lbl.type === 'BOS' && lbl.direction !== 'neutral' && det.direction !== lbl.direction) {
        continue;
      }
      const delta = Math.abs(detIndices[di] - lblIdx);
      if (delta <= K && delta < bestDelta) {
        bestDelta = delta;
        bestDi = di;
      }
    }

    if (bestDi >= 0) {
      usedDetections.add(bestDi);
      matchedPairs.push({
        label: lbl,
        detection: comparableDetections[bestDi],
        candleDelta: bestDelta,
      });
    } else {
      missedLabels.push(lbl);
    }
  }

  const extraDetections = comparableDetections.filter((_, idx) => !usedDetections.has(idx));

  const buildMetrics = (
    keys: string[],
    expCount: Map<string, number>,
    detCount: Map<string, number>,
    hitCount: Map<string, number>
  ): LabelCompareMetrics[] =>
    keys.map((key) => {
      const expected = expCount.get(key) ?? 0;
      const detected = detCount.get(key) ?? 0;
      const matched = hitCount.get(key) ?? 0;
      return {
        key,
        expected,
        detected,
        matched,
        precision: detected > 0 ? matched / detected : expected === 0 ? 1 : 0,
        recall: expected > 0 ? matched / expected : detected === 0 ? 1 : 0,
      };
    });

  // Per type
  const typeKeys: CsvLabelType[] = ['HH', 'HL', 'LH', 'LL', 'EQH', 'EQL', 'BOS'];
  const expByType = new Map<string, number>();
  const detByType = new Map<string, number>();
  const hitByType = new Map<string, number>();
  for (const l of labels) expByType.set(l.type, (expByType.get(l.type) ?? 0) + 1);
  for (const d of comparableDetections) detByType.set(d.type, (detByType.get(d.type) ?? 0) + 1);
  for (const m of matchedPairs) hitByType.set(m.label.type, (hitByType.get(m.label.type) ?? 0) + 1);

  // Per day
  const expByDay = new Map<string, number>();
  const detByDay = new Map<string, number>();
  const hitByDay = new Map<string, number>();
  const dayKeySet = new Set<string>();
  for (const l of labels) {
    dayKeySet.add(l.dateIst);
    expByDay.set(l.dateIst, (expByDay.get(l.dateIst) ?? 0) + 1);
  }
  for (const d of comparableDetections) {
    dayKeySet.add(d.sessionDate);
    detByDay.set(d.sessionDate, (detByDay.get(d.sessionDate) ?? 0) + 1);
  }
  for (const m of matchedPairs) {
    hitByDay.set(m.label.dateIst, (hitByDay.get(m.label.dateIst) ?? 0) + 1);
  }
  const dayKeys = [...dayKeySet].sort();

  return {
    toleranceCandles: K,
    totalExpected: labels.length,
    totalDetected: comparableDetections.length,
    totalMatched: matchedPairs.length,
    parseErrors,
    byType: buildMetrics(typeKeys, expByType, detByType, hitByType).filter(
      (m) => m.expected > 0 || m.detected > 0
    ),
    byDay: buildMetrics(dayKeys, expByDay, detByDay, hitByDay).map((m) => ({
      ...m,
      key: formatDateKeyIST(m.key),
    })),
    missedLabels,
    extraDetections,
    matchedPairs,
  };
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/** Export all SMC detections to CSV with formingTime and confirmedTime formatted in 12-hour IST. */
export function exportDetectionsToCsv(detections: readonly SmcDetection[]): string {
  const header = [
    'id',
    'detector',
    'type',
    'label',
    'direction',
    'price',
    'forming_time_ist',
    'confirmed_time_ist',
    'status',
    'session_date',
    'why',
    'note',
  ].join(',');

  const rows = detections.map((d) =>
    [
      d.id,
      d.detectorId,
      d.type,
      d.label,
      d.direction,
      d.price.toFixed(2),
      formatDateTimeIST(d.formingTime),
      formatDateTimeIST(d.confirmedTime),
      d.status,
      formatDateKeyIST(d.sessionDate),
      d.why,
      d.note ?? '',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [header, ...rows].join('\n');
}
