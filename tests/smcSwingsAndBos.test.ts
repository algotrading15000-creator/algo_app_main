import { describe, expect, it } from 'vitest';
import type { Candle } from '../src/shared/types.ts';
import { istDateTimeToUtcMs, MS_PER_MINUTE } from '../src/shared/time.ts';
import {
  DEFAULT_SMC_CONFIG,
  analyzeSmcCandles,
  compareDetectionsWithCsv,
  createDefaultSmcEngine,
  exportDetectionsToCsv,
  parseIstTimestampInput,
  type SmcEngineConfig,
} from '../src/smc-core/index.ts';

/**
 * Hand-written test-only candle fixture builder.
 * Strictly isolated inside tests/ and never importable by app code.
 */
function makeSeries(
  bars: [number, number, number, number][],
  dateStr = '2026-12-14',
  startHour = 9,
  startMinute = 15,
  stepMinutes = 5
): Candle[] {
  const startUtc = istDateTimeToUtcMs(dateStr, startHour, startMinute, 0, 0);
  return bars.map(([open, high, low, close], i) => ({
    token: '99926000',
    exchange: 'NSE',
    timeframe: '5m',
    timestampUtc: startUtc + i * stepMinutes * MS_PER_MINUTE,
    open,
    high,
    low,
    close,
    volume: 1000,
  }));
}

function baseConfig(overrides?: Partial<SmcEngineConfig>): SmcEngineConfig {
  return {
    timeframe: '5m',
    resetEachSession: overrides?.resetEachSession ?? DEFAULT_SMC_CONFIG.resetEachSession,
    swings: {
      ...DEFAULT_SMC_CONFIG.swings,
      ...(overrides?.swings ?? {}),
    },
    bos: {
      ...DEFAULT_SMC_CONFIG.bos,
      ...(overrides?.bos ?? {}),
    },
  };
}

describe('SMC Swings Detector (fractal)', () => {
  it('detects candle 0 at session start when allowSessionStartEdge=true and skips when false', () => {
    // Candle 0 has highest high (120) among candles 0,1,2 -> confirmed at candle 2 (R=2)
    const candles = makeSeries([
      [115, 120, 110, 118], // idx 0 (edge swing high at 120)
      [116, 117, 108, 110], // idx 1
      [110, 114, 105, 107], // idx 2 (confirms idx 0)
      [107, 112, 102, 111], // idx 3
      [111, 115, 106, 114], // idx 4
    ]);

    const edgeOn = analyzeSmcCandles(
      candles,
      baseConfig({ swings: { method: 'fractal', leftBars: 2, rightBars: 2, allowSessionStartEdge: true, equalityTolerancePoints: 0 } })
    );
    const firstHigh = edgeOn.detections.find((d) => d.type === 'FIRST_HIGH');
    expect(firstHigh).toBeDefined();
    expect(firstHigh!.formingTime).toBe(candles[0].timestampUtc);
    expect(firstHigh!.confirmedTime).toBe(candles[2].timestampUtc);
    expect(firstHigh!.price).toBe(120);
    expect(firstHigh!.label).toBe('first high');

    const edgeOff = analyzeSmcCandles(
      candles,
      baseConfig({ swings: { method: 'fractal', leftBars: 2, rightBars: 2, allowSessionStartEdge: false, equalityTolerancePoints: 0 } })
    );
    const hasIdx0 = edgeOff.detections.some((d) => d.formingTime === candles[0].timestampUtc);
    expect(hasIdx0).toBe(false);
  });

  it('skips a partial starting session that begins after 9:15 AM IST', () => {
    const partial = makeSeries(
      [
        [100, 110, 95, 105],
        [105, 115, 100, 108],
        [108, 112, 101, 103],
        [103, 106, 98, 99],
      ],
      '2026-12-11',
      11,
      0
    );
    const fullDay = makeSeries(
      [
        [100, 108, 95, 102],
        [102, 112, 99, 106],
        [106, 118, 104, 115], // high 118
        [115, 116, 108, 109],
        [109, 110, 105, 106],
      ],
      '2026-12-14',
      9,
      15
    );
    const res = analyzeSmcCandles([...partial, ...fullDay], baseConfig());
    expect(res.skippedPartialSessionDate).toBe('2026-12-11');
    expect(res.sessionMarkers).toHaveLength(1);
    expect(res.sessionMarkers[0].sessionDate).toBe('2026-12-14');
  });

  it('labels equal highs as EQH within equalityTolerancePoints', () => {
    // Two swing highs at 120 and 120.5 -> HH with tol=0, EQH with tol=1
    const candles = makeSeries([
      [100, 105, 95, 102],
      [102, 110, 100, 108],
      [108, 120, 106, 115], // high 120
      [115, 116, 107, 109],
      [109, 111, 104, 106],
      [106, 112, 105, 110],
      [110, 120.5, 108, 116], // high 120.5
      [116, 117, 108, 109],
      [109, 111, 103, 105],
    ]);

    const strict = analyzeSmcCandles(
      candles,
      baseConfig({ swings: { method: 'fractal', leftBars: 2, rightBars: 2, allowSessionStartEdge: false, equalityTolerancePoints: 0 } })
    );
    expect(strict.detections.filter((d) => d.swingKind === 'high').map((d) => d.type)).toEqual([
      'FIRST_HIGH',
      'HH',
    ]);

    const tolerant = analyzeSmcCandles(
      candles,
      baseConfig({ swings: { method: 'fractal', leftBars: 2, rightBars: 2, allowSessionStartEdge: false, equalityTolerancePoints: 1 } })
    );
    expect(tolerant.detections.filter((d) => d.swingKind === 'high').map((d) => d.type)).toEqual([
      'FIRST_HIGH',
      'EQH',
    ]);
  });

  it('respects resetEachSession ON vs carry-over OFF across two trading days', () => {
    const day1 = makeSeries(
      [
        [100, 104, 96, 102],
        [102, 108, 100, 106],
        [106, 120, 105, 115], // high 120
        [115, 114, 104, 106],
        [106, 108, 100, 102],
      ],
      '2026-12-14'
    );
    const day2 = makeSeries(
      [
        [115, 118, 112, 116],
        [116, 122, 114, 120],
        [120, 130, 118, 126], // high 130 (> 120!)
        [126, 124, 116, 118],
        [118, 120, 114, 116],
      ],
      '2026-12-15'
    );

    const resetOn = analyzeSmcCandles(day1.concat(day2), baseConfig({ resetEachSession: true }));
    const day2HighReset = resetOn.detections.find(
      (d) => d.sessionDate === '2026-12-15' && d.swingKind === 'high'
    );
    expect(day2HighReset?.type).toBe('FIRST_HIGH');

    const carryOver = analyzeSmcCandles(day1.concat(day2), baseConfig({ resetEachSession: false }));
    const day2HighCarry = carryOver.detections.find(
      (d) => d.sessionDate === '2026-12-15' && d.swingKind === 'high'
    );
    expect(day2HighCarry?.type).toBe('HH');
  });
});

describe('SMC BOS Detector', () => {
  it('ignores wick-only breaks when breakByWick=false and honors them when true', () => {
    const candles = makeSeries([
      [100, 105, 95, 103],
      [103, 110, 100, 108],
      [108, 120, 106, 114], // swing high 120 (confirmed idx 4)
      [114, 115, 108, 110],
      [110, 112, 105, 108],
      [108, 125, 107, 118], // wick 125 > 120, close 118 <= 120
      [118, 119, 110, 112],
    ]);

    const closeOnly = analyzeSmcCandles(
      candles,
      baseConfig({
        swings: { method: 'fractal', leftBars: 2, rightBars: 2, allowSessionStartEdge: false, equalityTolerancePoints: 0 },
        bos: { breakByWick: false, minBreakDistance: 0 },
      })
    );
    expect(closeOnly.detections.filter((d) => d.detectorId === 'bos')).toHaveLength(0);

    const byWick = analyzeSmcCandles(
      candles,
      baseConfig({
        swings: { method: 'fractal', leftBars: 2, rightBars: 2, allowSessionStartEdge: false, equalityTolerancePoints: 0 },
        bos: { breakByWick: true, minBreakDistance: 0 },
      })
    );
    const bosEvents = byWick.detections.filter((d) => d.detectorId === 'bos');
    expect(bosEvents).toHaveLength(1);
    expect(bosEvents[0].type).toBe('INITIAL_BREAK');
    expect(bosEvents[0].direction).toBe('bullish');
  });

  it('ignores breaks below minBreakDistance', () => {
    const candles = makeSeries([
      [100, 105, 95, 103],
      [103, 110, 100, 108],
      [108, 120, 106, 114], // swing high 120
      [114, 115, 108, 110],
      [110, 112, 105, 108],
      [108, 124, 107, 122], // closes +2 above 120
    ]);

    const res = analyzeSmcCandles(
      candles,
      baseConfig({
        swings: { method: 'fractal', leftBars: 2, rightBars: 2, allowSessionStartEdge: false, equalityTolerancePoints: 0 },
        bos: { breakByWick: false, minBreakDistance: 5 },
      })
    );
    expect(res.detections.filter((d) => d.detectorId === 'bos')).toHaveLength(0);
  });

  it('emits INITIAL_BREAK, then BOS, breaks each level only once, and OPPOSITE_BREAK flips state', () => {
    // Carefully constructed sequence with L=1, R=1 for compact readable fixtures:
    const candles = makeSeries([
      [100, 105, 95, 102],   // 0
      [102, 120, 100, 110],  // 1: swing high @ 120 (confirmed @ 2)
      [110, 112, 100, 105],  // 2
      [105, 108, 90, 96],    // 3: swing low @ 90 (confirmed @ 4)
      [96, 102, 92, 100],    // 4
      [100, 126, 99, 125],   // 5: closes 125 > 120 -> INITIAL_BREAK (sets BULLISH), high 120 marked broken
      [125, 128, 118, 126],  // 6: still > 120, MUST NOT break 120 again!
      [126, 135, 124, 130],  // 7: swing high @ 135 (confirmed @ 8)
      [130, 131, 122, 124],  // 8
      [124, 140, 123, 138],  // 9: closes 138 > 135 -> BOS (bullish)
      [138, 139, 115, 118],  // 10: pullback
      [118, 120, 105, 112],  // 11: swing low @ 105 (confirmed @ 12)
      [112, 115, 108, 114],  // 12
      [114, 115, 95, 98],    // 13: closes 98 < 105 -> OPPOSITE_BREAK (bearish, flips state)
    ]);

    const res = analyzeSmcCandles(
      candles,
      baseConfig({
        swings: { method: 'fractal', leftBars: 1, rightBars: 1, allowSessionStartEdge: false, equalityTolerancePoints: 0 },
        bos: { breakByWick: false, minBreakDistance: 0 },
      })
    );

    const bosEvents = res.detections.filter((d) => d.detectorId === 'bos');
    expect(bosEvents.map((e) => [e.type, e.direction, e.price])).toEqual([
      ['INITIAL_BREAK', 'bullish', 120],
      ['BOS', 'bullish', 135],
      ['OPPOSITE_BREAK', 'bearish', 122],
      ['BOS', 'bearish', 105],
    ]);
    expect(bosEvents[2].note).toBe('CHoCH not implemented yet');
    expect(res.bosState).toBe('BEARISH');

    // Broken swing levels marked status='broken'
    const firstHigh = res.detections.find((d) => d.formingTime === candles[1].timestampUtc);
    expect(firstHigh?.status).toBe('broken');
  });
});

describe('No-lookahead, replay equivalence, CSV tools, and performance', () => {
  const sampleCandles = makeSeries([
    [100, 104, 96, 101],
    [101, 118, 99, 112],
    [112, 114, 104, 106],
    [106, 108, 92, 95],
    [95, 100, 94, 99],
    [99, 125, 98, 122],
    [122, 124, 115, 118],
    [118, 130, 116, 127],
    [127, 128, 112, 114],
    [114, 136, 113, 134],
  ]);

  const cfg = baseConfig({
    swings: { method: 'fractal', leftBars: 1, rightBars: 1, allowSessionStartEdge: true, equalityTolerancePoints: 0 },
    bos: { breakByWick: false, minBreakDistance: 0 },
  });

  it('truncating candles at each detection confirmedTime still produces that exact detection', () => {
    const full = analyzeSmcCandles(sampleCandles, cfg);
    expect(full.detections.length).toBeGreaterThan(0);

    for (const det of full.detections) {
      const truncated = sampleCandles.filter((c) => c.timestampUtc <= det.confirmedTime);
      const rerun = analyzeSmcCandles(truncated, cfg);
      const found = rerun.detections.find(
        (d) =>
          d.type === det.type &&
          d.direction === det.direction &&
          d.price === det.price &&
          d.formingTime === det.formingTime &&
          d.confirmedTime === det.confirmedTime
      );
      expect(found).toBeDefined();
    }
  });

  it('produces identical results when stepping replay back and forward', () => {
    const engine = createDefaultSmcEngine(cfg);
    for (const c of sampleCandles) engine.update(c);
    const forward = engine.getDetections().map((d) => `${d.type}:${d.formingTime}:${d.confirmedTime}:${d.price}`);

    // Simulate stepping back to index 5 then forward again
    const replayAt5 = analyzeSmcCandles(sampleCandles.slice(0, 6), cfg);
    expect(replayAt5.detections.every((d) => d.confirmedTime <= sampleCandles[5].timestampUtc)).toBe(true);

    const replayBackToEnd = analyzeSmcCandles(sampleCandles, cfg);
    const afterReplay = replayBackToEnd.detections.map((d) => `${d.type}:${d.formingTime}:${d.confirmedTime}:${d.price}`);
    expect(afterReplay).toEqual(forward);
  });

  it('parses IST timestamps, compares CSV labels with precision/recall, and exports CSV', () => {
    const isoTs = '2026-12-14T09:15:00+05:30';
    const humanTs = '14 Dec 2026, 9:15 AM';
    expect(parseIstTimestampInput(isoTs)).toBe(parseIstTimestampInput(humanTs));

    const analysis = analyzeSmcCandles(sampleCandles, cfg);
    const exported = exportDetectionsToCsv(analysis.detections);
    expect(exported).toContain('forming_time_ist,confirmed_time_ist');
    expect(exported).toMatch(/AM|PM/);

    const bos = analysis.detections.find((d) => d.type === 'BOS' || d.type === 'INITIAL_BREAK');
    expect(bos).toBeDefined();
    const csv = `timestamp_ist,type,direction,price\n"${humanTs}",HH,bullish,118\n`;
    const cmp = compareDetectionsWithCsv(sampleCandles, analysis.detections, csv, 1);
    expect(cmp.parseErrors).toEqual([]);
    expect(cmp.totalExpected).toBe(1);
    expect(cmp.byType.length).toBeGreaterThan(0);
  });

  it('analyzes 5,000 candles in under 1 second', () => {
    const startUtc = istDateTimeToUtcMs('2026-01-05', 9, 15, 0, 0);
    const bars: Candle[] = [];
    let price = 24000;
    for (let i = 0; i < 5000; i += 1) {
      const wave = Math.sin(i / 5) * 40 + Math.cos(i / 13) * 25;
      const open = price;
      const close = 24000 + wave;
      const high = Math.max(open, close) + 8;
      const low = Math.min(open, close) - 8;
      price = close;
      // 75 bars per day (5m NSE session)
      const dayOffset = Math.floor(i / 75);
      const barInDay = i % 75;
      bars.push({
        token: '99926000',
        exchange: 'NSE',
        timeframe: '5m',
        timestampUtc: startUtc + dayOffset * 24 * 60 * MS_PER_MINUTE + barInDay * 5 * MS_PER_MINUTE,
        open,
        high,
        low,
        close,
        volume: 1000,
      });
    }

    const res = analyzeSmcCandles(bars, baseConfig());
    expect(res.analyzedCandleCount).toBe(5000);
    expect(res.detections.length).toBeGreaterThan(100);
    expect(res.elapsedMs).toBeLessThan(1000);
  });
});
