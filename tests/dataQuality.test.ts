import { describe, expect, it } from 'vitest';
import { analyzeCandles } from '../src/shared/dataQuality.ts';
import { istDateTimeToUtcMs } from '../src/shared/time.ts';
import type { Candle } from '../src/shared/types.ts';

function bar(
  dateStr: string,
  h: number,
  m: number,
  o = 100,
  hi = 102,
  lo = 99,
  c = 101,
  v = 1000
): Candle {
  return {
    token: '99926000',
    exchange: 'NSE',
    timeframe: '5m',
    timestampUtc: istDateTimeToUtcMs(dateStr, h, m),
    open: o,
    high: hi,
    low: lo,
    close: c,
    volume: v,
  };
}

describe('analyzeCandles', () => {
  it('reports zero issues on a clean contiguous intraday sequence', () => {
    const candles = [
      bar('2026-01-12', 9, 15),
      bar('2026-01-12', 9, 20),
      bar('2026-01-12', 9, 25),
      bar('2026-01-12', 9, 30),
    ];

    const report = analyzeCandles(candles, {
      token: '99926000',
      exchange: 'NSE',
      timeframe: '5m',
    });

    expect(report.totalStored).toBe(4);
    expect(report.expectedInSession).toBe(4);
    expect(report.completenessPct).toBe(100);
    expect(report.issues).toHaveLength(0);
  });

  it('detects duplicates, out-of-order timestamps, non-positive prices, and high < low', () => {
    const candles = [
      bar('2026-01-12', 9, 20, 100, 105, 98, 102),
      bar('2026-01-12', 9, 15, 0, 102, 99, 101), // out of order + non-positive
      bar('2026-01-12', 9, 20, 100, 95, 105, 102), // duplicate + high below low
    ];

    const report = analyzeCandles(candles, {
      token: '99926000',
      exchange: 'NSE',
      timeframe: '5m',
    });

    expect(report.summary.outOfOrder).toBe(1);
    expect(report.summary.duplicates).toBe(1);
    expect(report.summary.nonPositivePrices).toBe(1);
    expect(report.summary.highBelowLow).toBe(1);
  });

  it('detects missing candles and large intraday gaps while skipping weekends and holidays', () => {
    const holidays = new Set(['2026-01-26']); // Republic Day (Monday)
    const candles = [
      // Friday 2026-01-23 last slot
      bar('2026-01-23', 15, 25),
      // Tuesday 2026-01-27 open + gap to 09:35 (skips 09:20, 09:25, 09:30)
      bar('2026-01-27', 9, 15),
      bar('2026-01-27', 9, 35),
    ];

    const report = analyzeCandles(candles, {
      token: '99926000',
      exchange: 'NSE',
      timeframe: '5m',
      holidayDates: holidays,
    });

    // Should flag missing 09:20, 09:25, 09:30 on Tue 2026-01-27 ONLY (Sat, Sun, Mon holiday skipped)
    expect(report.summary.missingCandles).toBe(3);
    expect(report.summary.largeGaps).toBe(1);
    expect(report.expectedInSession).toBe(6);
    expect(report.completenessPct).toBe(50);
  });

  it('flags candles outside NSE session hours', () => {
    const candles = [bar('2026-01-12', 8, 55), bar('2026-01-12', 9, 15)];
    const report = analyzeCandles(candles, {
      token: '99926000',
      exchange: 'NSE',
      timeframe: '5m',
    });
    expect(report.summary.outsideSession).toBe(1);
  });
});
