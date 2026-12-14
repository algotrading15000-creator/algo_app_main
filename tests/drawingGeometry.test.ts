import { describe, expect, it } from 'vitest';
import type { Candle } from '../src/shared/types.ts';
import {
  createDefaultDrawingStyle,
  type DrawingRecord,
  type DrawingType,
} from '../src/shared/drawingTypes.ts';
import {
  applyMagnetSnap,
  countBarsBetween,
  findNearestCandleIndex,
  formatDurationCompact,
  pointToScreen,
  screenToPoint,
  snapTimeToNearestCandle,
  type CoordinateAdapter,
} from '../src/chart/drawings/coords.ts';
import {
  distanceToRay,
  distanceToSegment,
  hitTestDrawings,
  hitTestSingleDrawing,
} from '../src/chart/drawings/hitTest.ts';

// Deterministic linear adapter for pure coordinate/hit-test unit tests:
// time 1000..1600 -> x 0..600 (1 px per sec)
// price 100..200  -> y 200..0 (2 px per price point, inverted like screen coords)
const mockAdapter: CoordinateAdapter = {
  timeToX: (t) => t - 1000,
  priceToY: (p) => (200 - p) * 2,
  xToTime: (x) => 1000 + x,
  yToPrice: (y) => 200 - y / 2,
};

const sampleCandles: Candle[] = [
  { token: 'T', exchange: 'NSE', timeframe: '5m', timestampUtc: 1000_000, open: 110, high: 125, low: 105, close: 120, volume: 10 },
  { token: 'T', exchange: 'NSE', timeframe: '5m', timestampUtc: 1300_000, open: 120, high: 140, low: 118, close: 135, volume: 10 },
  { token: 'T', exchange: 'NSE', timeframe: '5m', timestampUtc: 1600_000, open: 135, high: 150, low: 130, close: 145, volume: 10 },
];

function makeDrawing(
  id: string,
  type: DrawingType,
  points: { timeSec: number; price: number }[],
  text?: string
): DrawingRecord {
  return {
    id,
    token: '99926000',
    exchange: 'NSE',
    timeframe: '5m',
    type,
    points,
    style: createDefaultDrawingStyle(type),
    text,
    createdAtUtc: 0,
    updatedAtUtc: 0,
  };
}

describe('drawing coordinate conversions', () => {
  it('round-trips screen <-> price/time coordinates cleanly', () => {
    const pt = { timeSec: 1300, price: 150 };
    const screen = pointToScreen(pt, mockAdapter, sampleCandles);
    expect(screen).toEqual({ x: 300, y: 100 });

    const roundTrip = screenToPoint(screen!, mockAdapter, sampleCandles, true);
    expect(roundTrip).toEqual({ timeSec: 1300, price: 150 });
  });

  it('snaps timestamps to the nearest candle using binary search', () => {
    expect(findNearestCandleIndex(sampleCandles, 1140)).toBe(0);
    expect(findNearestCandleIndex(sampleCandles, 1160)).toBe(1);
    expect(snapTimeToNearestCandle(sampleCandles, 1460)).toBe(1600);
    expect(countBarsBetween(sampleCandles, 1000, 1600)).toBe(2);
  });

  it('snaps price to nearest OHLC value in magnet mode', () => {
    // At candle 1300: O=120, H=140, L=118, C=135
    const nearHigh = applyMagnetSnap({ timeSec: 1290, price: 139.2 }, sampleCandles, mockAdapter);
    expect(nearHigh).toEqual({ timeSec: 1300, price: 140 });

    const nearLow = applyMagnetSnap({ timeSec: 1310, price: 117.5 }, sampleCandles, mockAdapter);
    expect(nearLow).toEqual({ timeSec: 1300, price: 118 });
  });

  it('formats durations compactly', () => {
    expect(formatDurationCompact(45)).toBe('45s');
    expect(formatDurationCompact(900)).toBe('15m');
    expect(formatDurationCompact(5400)).toBe('1h 30m');
    expect(formatDurationCompact(90000)).toBe('1d 1h');
  });
});

describe('drawing hit-testing', () => {
  it('computes accurate segment and ray distances', () => {
    expect(distanceToSegment({ x: 50, y: 10 }, { x: 0, y: 0 }, { x: 100, y: 0 })).toBe(10);
    expect(distanceToSegment({ x: 120, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 0 })).toBe(20);
    // Ray continues past B(100,0)
    expect(distanceToRay({ x: 120, y: 3 }, { x: 0, y: 0 }, { x: 100, y: 0 })).toBe(3);
    // Ray does NOT continue behind A(0,0)
    expect(distanceToRay({ x: -15, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 0 })).toBe(15);
  });

  it('prioritizes anchor handles over body hits', () => {
    const line = makeDrawing('l1', 'trendline', [
      { timeSec: 1000, price: 120 },
      { timeSec: 1300, price: 150 },
    ]);
    const handleHit = hitTestSingleDrawing(line, { x: 302, y: 101 }, mockAdapter, sampleCandles);
    expect(handleHit?.handleIndex).toBe(1);

    const bodyHit = hitTestSingleDrawing(line, { x: 150, y: 130 }, mockAdapter, sampleCandles);
    expect(bodyHit?.drawingId).toBe('l1');
    expect(bodyHit?.handleIndex).toBeNull();

    const miss = hitTestSingleDrawing(line, { x: 150, y: 20 }, mockAdapter, sampleCandles);
    expect(miss).toBeNull();
  });

  it('hit-tests horizontal, horizontal ray, vertical, rectangle, fib, position, and text tools', () => {
    const hline = makeDrawing('h1', 'horizontal_line', [{ timeSec: 1000, price: 150 }]);
    expect(hitTestSingleDrawing(hline, { x: 550, y: 102 }, mockAdapter)?.drawingId).toBe('h1');

    const hray = makeDrawing('hr1', 'horizontal_ray', [{ timeSec: 1300, price: 150 }]);
    expect(hitTestSingleDrawing(hray, { x: 200, y: 100 }, mockAdapter)).toBeNull();
    expect(hitTestSingleDrawing(hray, { x: 450, y: 100 }, mockAdapter)?.drawingId).toBe('hr1');

    const vline = makeDrawing('v1', 'vertical_line', [{ timeSec: 1300, price: 150 }]);
    expect(hitTestSingleDrawing(vline, { x: 302, y: 10 }, mockAdapter)?.drawingId).toBe('v1');

    const rect = makeDrawing('r1', 'rectangle', [
      { timeSec: 1000, price: 160 },
      { timeSec: 1300, price: 120 },
    ]);
    expect(hitTestSingleDrawing(rect, { x: 150, y: 120 }, mockAdapter)?.drawingId).toBe('r1');
    expect(hitTestSingleDrawing(rect, { x: 450, y: 120 }, mockAdapter)).toBeNull();

    const fib = makeDrawing('f1', 'fib_retracement', [
      { timeSec: 1000, price: 100 },
      { timeSec: 1400, price: 200 },
    ]);
    // 0.5 level is at price 150 -> y = 100
    expect(hitTestSingleDrawing(fib, { x: 200, y: 101 }, mockAdapter)?.drawingId).toBe('f1');

    const longPos = makeDrawing('lp1', 'long_position', [
      { timeSec: 1000, price: 150 },
      { timeSec: 1300, price: 180 },
      { timeSec: 1300, price: 135 },
    ]);
    expect(hitTestSingleDrawing(longPos, { x: 150, y: 70 }, mockAdapter)?.drawingId).toBe('lp1');

    const txt = makeDrawing('t1', 'text', [{ timeSec: 1100, price: 150 }], 'Breakout');
    expect(hitTestSingleDrawing(txt, { x: 120, y: 90 }, mockAdapter)?.drawingId).toBe('t1');
  });

  it('returns topmost drawing when multiple drawings overlap', () => {
    const bottom = makeDrawing('bottom', 'horizontal_line', [{ timeSec: 1000, price: 150 }]);
    const top = makeDrawing('top', 'horizontal_line', [{ timeSec: 1000, price: 150 }]);
    const hit = hitTestDrawings([bottom, top], { x: 250, y: 100 }, mockAdapter);
    expect(hit?.drawingId).toBe('top');
  });
});
