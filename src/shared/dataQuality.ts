import type {
  Candle,
  ExchangeSegment,
  QualityIssue,
  QualityReport,
  Timeframe,
} from './types.ts';
import {
  addISTCalendarDays,
  formatIST,
  formatISTDate,
  getExpectedSessionSlotsUtc,
  getSessionBoundsUtc,
  isTradingDayIST,
  timeframeToMs,
} from './time.ts';

export interface DataQualityOptions {
  token: string;
  exchange: ExchangeSegment;
  timeframe: Timeframe;
  holidayDates?: Set<string>;
  maxIssues?: number;
}

/**
 * Inspects stored candles (preserving input order) for data integrity problems:
 * - Duplicates
 * - Out-of-order timestamps
 * - Missing candles inside NSE regular sessions (09:15–15:30 IST, excluding weekends & holidays)
 * - Zero or negative prices
 * - High below low (and open/close outside [low, high])
 * - Gaps larger than expected (> 2x timeframe inside the same session)
 * - Candles falling outside regular session hours
 */
export function analyzeCandles(
  candles: Candle[],
  options: DataQualityOptions
): QualityReport {
  const {
    token,
    exchange,
    timeframe,
    holidayDates = new Set<string>(),
    maxIssues = 1000,
  } = options;

  const summary = {
    duplicates: 0,
    outOfOrder: 0,
    missingCandles: 0,
    nonPositivePrices: 0,
    highBelowLow: 0,
    invalidOhlcRange: 0,
    largeGaps: 0,
    outsideSession: 0,
  };

  const issues: QualityIssue[] = [];
  let issueCounter = 1;
  let truncated = false;

  const pushIssue = (
    type: QualityIssue['type'],
    severity: QualityIssue['severity'],
    timestampUtc: number,
    message: string,
    details?: string
  ) => {
    if (issues.length >= maxIssues) {
      truncated = true;
      return;
    }
    issues.push({
      id: `${type}-${issueCounter++}`,
      type,
      severity,
      timestampUtc,
      timestampIst: formatIST(timestampUtc),
      message,
      details,
    });
  };

  if (candles.length === 0) {
    return {
      token,
      exchange,
      timeframe,
      fromUtc: null,
      toUtc: null,
      checkedAtUtc: Date.now(),
      totalStored: 0,
      expectedInSession: 0,
      completenessPct: 0,
      summary,
      issues: [],
      truncated: false,
    };
  }

  const seenTimestamps = new Set<number>();
  const uniqueCandlesByTs = new Map<number, Candle>();
  let prevRawTs: number | null = null;

  for (const c of candles) {
    // 1. Out-of-order check on raw sequence
    if (prevRawTs !== null && c.timestampUtc < prevRawTs) {
      summary.outOfOrder += 1;
      pushIssue(
        'OUT_OF_ORDER',
        'error',
        c.timestampUtc,
        'Candle timestamp is earlier than previous candle in sequence',
        `Previous: ${formatIST(prevRawTs)} · Current: ${formatIST(c.timestampUtc)}`
      );
    }
    prevRawTs = c.timestampUtc;

    // 2. Duplicate timestamp check
    if (seenTimestamps.has(c.timestampUtc)) {
      summary.duplicates += 1;
      pushIssue(
        'DUPLICATE',
        'error',
        c.timestampUtc,
        'Duplicate candle timestamp detected',
        `Token ${c.token} · Timeframe ${timeframe}`
      );
    } else {
      seenTimestamps.add(c.timestampUtc);
      uniqueCandlesByTs.set(c.timestampUtc, c);
    }

    // 3. Zero or negative prices
    if (c.open <= 0 || c.high <= 0 || c.low <= 0 || c.close <= 0) {
      summary.nonPositivePrices += 1;
      pushIssue(
        'NON_POSITIVE_PRICE',
        'error',
        c.timestampUtc,
        'One or more OHLC prices are zero or negative',
        `O=${c.open} H=${c.high} L=${c.low} C=${c.close}`
      );
    }

    // 4. High below low
    if (c.high < c.low) {
      summary.highBelowLow += 1;
      pushIssue(
        'HIGH_BELOW_LOW',
        'error',
        c.timestampUtc,
        `High (${c.high}) is lower than Low (${c.low})`,
        `O=${c.open} H=${c.high} L=${c.low} C=${c.close}`
      );
    } else if (
      c.high < Math.max(c.open, c.close) ||
      c.low > Math.min(c.open, c.close)
    ) {
      summary.invalidOhlcRange += 1;
      pushIssue(
        'INVALID_OHLC_RANGE',
        'warning',
        c.timestampUtc,
        'Open or Close falls outside [Low, High] range',
        `O=${c.open} H=${c.high} L=${c.low} C=${c.close}`
      );
    }

    // 5. Session boundary check (for intraday timeframes)
    if (timeframe !== '1d') {
      const dateStr = formatISTDate(c.timestampUtc);
      const { openUtc, closeUtc } = getSessionBoundsUtc(dateStr);
      if (c.timestampUtc < openUtc || c.timestampUtc >= closeUtc) {
        summary.outsideSession += 1;
        pushIssue(
          'OUTSIDE_SESSION',
          'warning',
          c.timestampUtc,
          'Candle timestamp lies outside regular NSE session (09:15–15:30 IST)'
        );
      }
    }
  }

  // Sort unique candles by timestamp for gap & missing-slot checks.
  const sortedTimestamps = Array.from(uniqueCandlesByTs.keys()).sort((a, b) => a - b);
  const fromUtc = sortedTimestamps[0];
  const toUtc = sortedTimestamps[sortedTimestamps.length - 1];
  const tfMs = timeframeToMs(timeframe);

  // 6. Intraday gaps larger than expected (> 2x timeframe inside the same session date)
  if (timeframe !== '1d') {
    for (let i = 1; i < sortedTimestamps.length; i++) {
      const prevTs = sortedTimestamps[i - 1];
      const currTs = sortedTimestamps[i];
      if (formatISTDate(prevTs) !== formatISTDate(currTs)) continue;
      const diffMs = currTs - prevTs;
      if (diffMs > tfMs * 2) {
        const missingBetween = Math.round(diffMs / tfMs) - 1;
        summary.largeGaps += 1;
        pushIssue(
          'LARGE_GAP',
          'warning',
          currTs,
          `Gap of ${Math.round(diffMs / 60000)}m inside session (${missingBetween} intervals skipped)`,
          `From ${formatIST(prevTs, { includeDate: false })} to ${formatIST(currTs, { includeDate: false })}`
        );
      }
    }
  }

  // 7. Missing candles inside NSE sessions across the observed date span.
  const startDate = formatISTDate(fromUtc);
  const endDate = formatISTDate(toUtc);
  let expectedInSession = 0;
  let presentExpected = 0;
  let cursorDate = startDate;
  let safetyCounter = 0;

  while (cursorDate <= endDate && safetyCounter < 2500) {
    safetyCounter += 1;
    const { openUtc } = getSessionBoundsUtc(cursorDate);
    if (isTradingDayIST(openUtc, holidayDates)) {
      const expectedSlots = getExpectedSessionSlotsUtc(cursorDate, timeframe);
      for (const slotUtc of expectedSlots) {
        if (slotUtc < fromUtc || slotUtc > toUtc) continue;
        expectedInSession += 1;
        if (uniqueCandlesByTs.has(slotUtc)) {
          presentExpected += 1;
        } else {
          summary.missingCandles += 1;
          pushIssue(
            'MISSING_CANDLE',
            'warning',
            slotUtc,
            `Missing ${timeframe} candle inside regular NSE session`
          );
        }
      }
    }
    cursorDate = addISTCalendarDays(cursorDate, 1);
  }

  const completenessPct =
    expectedInSession > 0
      ? Number(((presentExpected / expectedInSession) * 100).toFixed(2))
      : 100;

  issues.sort((a, b) => a.timestampUtc - b.timestampUtc);

  return {
    token,
    exchange,
    timeframe,
    fromUtc,
    toUtc,
    checkedAtUtc: Date.now(),
    totalStored: candles.length,
    expectedInSession,
    completenessPct,
    summary,
    issues,
    truncated,
  };
}
