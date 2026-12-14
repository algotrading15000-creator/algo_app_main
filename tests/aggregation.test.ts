import { describe, expect, it } from 'vitest';
import type { Candle } from '../src/shared/types.ts';
import {
  aggregateCandles,
  getBaseTimeframe,
  isNativeTimeframe,
} from '../src/shared/aggregation.ts';
import {
  formatIST,
  formatISTDate,
  istDateTimeToUtcMs,
  timeframeToSmartApiInterval,
} from '../src/shared/time.ts';
import { SAFE_CHUNK_DAYS, SMARTAPI_MAX_DAYS_PER_REQUEST } from '../src/shared/chunking.ts';

function makeBar(
  timestampUtc: number,
  timeframe: Candle['timeframe'],
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number
): Candle {
  return {
    token: '99926000',
    exchange: 'NSE',
    timeframe,
    timestampUtc,
    open,
    high,
    low,
    close,
    volume,
  };
}

function makeIntradaySession1m(dateStr: string, basePrice = 100): Candle[] {
  // Regular NSE session: 09:15 to 15:29 IST (375 1-minute bars)
  const bars: Candle[] = [];
  const startUtc = istDateTimeToUtcMs(dateStr, 9, 15);
  for (let m = 0; m < 375; m++) {
    const o = basePrice + m;
    const h = o + 2;
    const l = o - 1;
    const c = o + 0.5;
    bars.push(makeBar(startUtc + m * 60_000, '1m', o, h, l, c, 10 + m));
  }
  return bars;
}

describe('SmartAPI native timeframe mapping', () => {
  it('recognizes verified Angel One native intervals including 10m', () => {
    expect(isNativeTimeframe('10m')).toBe(true);
    expect(timeframeToSmartApiInterval('10m')).toBe('TEN_MINUTE');
    expect(SMARTAPI_MAX_DAYS_PER_REQUEST['10m']).toBe(100);
    expect(SAFE_CHUNK_DAYS['10m']).toBe(100);

    expect(getBaseTimeframe('2m')).toBe('1m');
    expect(getBaseTimeframe('45m')).toBe('1m');
    expect(getBaseTimeframe('2h')).toBe('1h');
    expect(getBaseTimeframe('3h')).toBe('1h');
    expect(getBaseTimeframe('4h')).toBe('1h');
    expect(getBaseTimeframe('2d')).toBe('1d');
    expect(getBaseTimeframe('30d')).toBe('1d');
  });
});

describe('Intraday aggregation (09:15 IST anchor, daily reset, short last bucket)', () => {
  it('aggregates 1m -> 2m with OHLCV merge and short 1-minute last bucket (15:29 IST)', () => {
    const day1 = makeIntradaySession1m('2025-01-06', 100);
    const afterClose = istDateTimeToUtcMs('2025-01-06', 16, 0);
    const { candles, lastBarIncomplete } = aggregateCandles(day1, '2m', { nowUtc: afterClose });

    // 375 mins / 2 = 187 full 2m buckets + 1 short 1m bucket (15:29)
    expect(candles).toHaveLength(188);
    expect(lastBarIncomplete).toBe(false);

    // First bar: 09:15 + 09:16 merged
    const first = candles[0];
    expect(formatIST(first.timestampUtc, { includeSeconds: false })).toBe('6 Jan 2025, 9:15 AM IST');
    expect(first.open).toBe(day1[0].open);
    expect(first.high).toBe(Math.max(day1[0].high, day1[1].high));
    expect(first.low).toBe(Math.min(day1[0].low, day1[1].low));
    expect(first.close).toBe(day1[1].close);
    expect(first.volume).toBe(day1[0].volume + day1[1].volume);
    expect(first.isComplete).toBe(true);

    // Last short bucket: 15:29 only
    const last = candles[candles.length - 1];
    expect(formatIST(last.timestampUtc, { includeSeconds: false })).toBe('6 Jan 2025, 3:29 PM IST');
    expect(last.open).toBe(day1[374].open);
    expect(last.close).toBe(day1[374].close);
    expect(last.volume).toBe(day1[374].volume);
  });

  it('aggregates 1m -> 45m anchored to 09:15 IST with 15-minute trailing bucket (15:15–15:30)', () => {
    const day1 = makeIntradaySession1m('2025-01-06', 200);
    const day2 = makeIntradaySession1m('2025-01-07', 600);
    const { candles } = aggregateCandles([...day1, ...day2], '45m', {
      nowUtc: istDateTimeToUtcMs('2025-01-08', 10, 0),
    });

    // 375 mins = 8 × 45m (360m) + 1 × 15m (15:15–15:30) = 9 buckets per day
    expect(candles).toHaveLength(18);
    expect(formatIST(candles[0].timestampUtc, { includeSeconds: false })).toBe('6 Jan 2025, 9:15 AM IST');
    expect(formatIST(candles[8].timestampUtc, { includeSeconds: false })).toBe('6 Jan 2025, 3:15 PM IST');
    // Must reset cleanly on next day — never cross day boundary
    expect(formatIST(candles[9].timestampUtc, { includeSeconds: false })).toBe('7 Jan 2025, 9:15 AM IST');
    expect(candles[8].volume).toBe(day1.slice(360, 375).reduce((s, b) => s + b.volume, 0));
    expect(candles[9].open).toBe(day2[0].open);
  });

  it('aggregates 1h -> 2h and 4h with short end-of-day buckets', () => {
    const d = '2025-01-06';
    const hourly: Candle[] = [
      makeBar(istDateTimeToUtcMs(d, 9, 15), '1h', 100, 110, 95, 105, 1000),
      makeBar(istDateTimeToUtcMs(d, 10, 15), '1h', 105, 115, 100, 112, 1200),
      makeBar(istDateTimeToUtcMs(d, 11, 15), '1h', 112, 118, 108, 110, 800),
      makeBar(istDateTimeToUtcMs(d, 12, 15), '1h', 110, 125, 109, 120, 900),
      makeBar(istDateTimeToUtcMs(d, 13, 15), '1h', 120, 122, 114, 115, 700),
      makeBar(istDateTimeToUtcMs(d, 14, 15), '1h', 115, 119, 111, 117, 600),
      makeBar(istDateTimeToUtcMs(d, 15, 15), '1h', 117, 121, 116, 120, 500),
    ];

    const h2 = aggregateCandles(hourly, '2h', {
      nowUtc: istDateTimeToUtcMs(d, 16, 0),
    }).candles;
    // 09:15 (2h), 11:15 (2h), 13:15 (2h), 15:15 (short 15m)
    expect(h2).toHaveLength(4);
    expect(formatIST(h2[0].timestampUtc, { includeSeconds: false })).toBe('6 Jan 2025, 9:15 AM IST');
    expect(h2[0].open).toBe(100);
    expect(h2[0].high).toBe(115);
    expect(h2[0].low).toBe(95);
    expect(h2[0].close).toBe(112);
    expect(h2[0].volume).toBe(2200);
    expect(formatIST(h2[3].timestampUtc, { includeSeconds: false })).toBe('6 Jan 2025, 3:15 PM IST');
    expect(h2[3].volume).toBe(500);

    const h4 = aggregateCandles(hourly, '4h', {
      nowUtc: istDateTimeToUtcMs(d, 14, 0), // Still inside 13:15–15:30 bucket!
    });
    expect(h4.candles).toHaveLength(2);
    expect(h4.candles[0].isComplete).toBe(true);
    expect(h4.candles[1].isComplete).toBe(false);
    expect(h4.lastBarIncomplete).toBe(true);
  });

  it('marks the still-forming intraday last bar as incomplete', () => {
    const partial = makeIntradaySession1m('2025-01-06', 100).slice(0, 1); // Only 09:15
    const nowMidBucket = istDateTimeToUtcMs('2025-01-06', 9, 16, 15); // Still inside 09:15–09:17 2m bar
    const res = aggregateCandles(partial, '2m', { nowUtc: nowMidBucket });
    expect(res.candles).toHaveLength(1);
    expect(res.candles[0].isComplete).toBe(false);
    expect(res.lastBarIncomplete).toBe(true);
  });
});

describe('Multi-day N-day aggregation (year-anchored & holiday-aware)', () => {
  it('anchors 3D bars to first trading day of calendar year and skips holidays identically across partial ranges', () => {
    // 2025-01-01 is Wednesday. Suppose 2025-01-01 is a holiday!
    const holidays = new Set<string>(['2025-01-01']);
    // Trading days of Jan 2025:
    // idx 0: Thu 2025-01-02
    // idx 1: Fri 2025-01-03
    // (Sat/Sun skipped)
    // idx 2: Mon 2025-01-06  <- ends group 0 [0,1,2]
    // idx 3: Tue 2025-01-07  <- starts group 1 [3,4,5]
    // idx 4: Wed 2025-01-08
    // idx 5: Thu 2025-01-09
    // idx 6: Fri 2025-01-10  <- starts group 2
    const dailyDates = [
      '2025-01-02',
      '2025-01-03',
      '2025-01-06',
      '2025-01-07',
      '2025-01-08',
      '2025-01-09',
      '2025-01-10',
    ];
    const daily = dailyDates.map((d, i) =>
      makeBar(istDateTimeToUtcMs(d, 9, 15), '1d', 100 + i * 10, 110 + i * 10, 90 + i * 10, 105 + i * 10, 1000 * (i + 1))
    );

    const full = aggregateCandles(daily, '3d', {
      holidayDates: holidays,
      nowUtc: istDateTimeToUtcMs('2025-02-01', 10, 0),
    });
    expect(full.candles).toHaveLength(3);
    expect(formatISTDate(full.candles[0].timestampUtc)).toBe('2025-01-02');
    expect(full.candles[0].open).toBe(100);
    expect(full.candles[0].high).toBe(130);
    expect(full.candles[0].low).toBe(90);
    expect(full.candles[0].close).toBe(125);
    expect(full.candles[0].volume).toBe(1000 + 2000 + 3000);

    expect(formatISTDate(full.candles[1].timestampUtc)).toBe('2025-01-07');
    expect(full.candles[1].volume).toBe(4000 + 5000 + 6000);

    expect(formatISTDate(full.candles[2].timestampUtc)).toBe('2025-01-10');
    expect(full.candles[2].volume).toBe(7000);

    // Partial slice loaded starting mid-week (2025-01-06..2025-01-10) MUST preserve identical bar boundaries!
    const partial = aggregateCandles(daily.slice(2), '3d', {
      holidayDates: holidays,
      nowUtc: istDateTimeToUtcMs('2025-02-01', 10, 0),
    });
    expect(formatISTDate(partial.candles[0].timestampUtc)).toBe('2025-01-02');
    expect(formatISTDate(partial.candles[1].timestampUtc)).toBe('2025-01-07');
    expect(formatISTDate(partial.candles[2].timestampUtc)).toBe('2025-01-10');
  });

  it('marks an ongoing N-day bar incomplete until its final trading day closes', () => {
    const daily = [
      makeBar(istDateTimeToUtcMs('2025-01-02', 9, 15), '1d', 100, 105, 99, 104, 500),
      makeBar(istDateTimeToUtcMs('2025-01-03', 9, 15), '1d', 104, 108, 101, 107, 600),
    ];
    // With 2025-01-01 marked as a holiday, 3D group is [Thu Jan 2, Fri Jan 3, Mon Jan 6].
    const holidays = new Set<string>(['2025-01-01']);
    const midGroup = aggregateCandles(daily, '3d', {
      holidayDates: holidays,
      nowUtc: istDateTimeToUtcMs('2025-01-03', 16, 0),
    });
    expect(midGroup.candles).toHaveLength(1);
    expect(midGroup.candles[0].isComplete).toBe(false);
    expect(midGroup.lastBarIncomplete).toBe(true);

    // After Jan 6 15:30 IST close, the 3D bar is complete.
    const doneGroup = aggregateCandles(daily, '3d', {
      holidayDates: holidays,
      nowUtc: istDateTimeToUtcMs('2025-01-06', 15, 31),
    });
    expect(doneGroup.candles[0].isComplete).toBe(true);
    expect(doneGroup.lastBarIncomplete).toBe(false);
  });

  it('never merges bars across calendar year boundary (short last bar of year)', () => {
    const daily = [
      makeBar(istDateTimeToUtcMs('2024-12-30', 9, 15), '1d', 100, 105, 98, 102, 1000),
      makeBar(istDateTimeToUtcMs('2024-12-31', 9, 15), '1d', 102, 106, 101, 104, 1000),
      makeBar(istDateTimeToUtcMs('2025-01-01', 9, 15), '1d', 105, 110, 104, 108, 1000),
    ];
    const res = aggregateCandles(daily, '5d', {
      nowUtc: istDateTimeToUtcMs('2025-02-01', 10, 0),
    });
    expect(res.candles.length).toBe(2);
    expect(formatISTDate(res.candles[0].timestampUtc).startsWith('2024')).toBe(true);
    expect(formatISTDate(res.candles[1].timestampUtc)).toBe('2025-01-01');
  });
});
