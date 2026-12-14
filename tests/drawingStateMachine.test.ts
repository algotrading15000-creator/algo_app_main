import { describe, expect, it } from 'vitest';
import type { Candle } from '../src/shared/types.ts';
import {
  getRequiredPointCount,
  type DrawingPoint,
  type DrawingType,
  type ScreenPoint,
} from '../src/shared/drawingTypes.ts';
import {
  applyMagnetSnap,
  pointToScreen,
  screenToPoint,
  type CoordinateAdapter,
} from '../src/chart/drawings/coords.ts';
import { DrawingInteractionMachine } from '../src/chart/drawings/stateMachine.ts';

const BASE_TIME_SEC = 1_735_600_000;
const STEP_SEC = 300; // 5m
const PX_PER_BAR = 20;
const BASE_PRICE = 24_000;
const PX_PER_POINT = 1; // 1px = 1 price unit, inverted Y

const SAMPLE_CANDLES: Candle[] = Array.from({ length: 20 }, (_, idx) => {
  const open = BASE_PRICE + idx * 5;
  const close = open + (idx % 2 === 0 ? 4 : -2);
  return {
    token: '99926000',
    exchange: 'NSE',
    timeframe: '5m',
    timestampUtc: (BASE_TIME_SEC + idx * STEP_SEC) * 1000,
    open,
    high: Math.max(open, close) + 6,
    low: Math.min(open, close) - 6,
    close,
    volume: 1000 + idx * 50,
  };
});

/**
 * Deterministic linear coordinate adapter matching Lightweight Charts behavior:
 * - Returns null from `xToTime` outside [firstCandle, lastCandle] to simulate right/left whitespace
 * - Exposes `xToLogical` / `logicalToX` so extrapolation math is exercised end-to-end
 */
function makeAdapter(): CoordinateAdapter {
  const firstSec = BASE_TIME_SEC;
  const lastSec = BASE_TIME_SEC + (SAMPLE_CANDLES.length - 1) * STEP_SEC;
  return {
    timeToX(timeSec: number): number | null {
      if (timeSec < firstSec || timeSec > lastSec) return null;
      return ((timeSec - firstSec) / STEP_SEC) * PX_PER_BAR;
    },
    xToTime(x: number): number | null {
      const logical = x / PX_PER_BAR;
      if (logical < 0 || logical > SAMPLE_CANDLES.length - 1) return null;
      return firstSec + Math.round(logical) * STEP_SEC;
    },
    logicalToX(logical: number): number {
      return logical * PX_PER_BAR;
    },
    xToLogical(x: number): number {
      return x / PX_PER_BAR;
    },
    priceToY(price: number): number {
      return 500 - (price - BASE_PRICE) * PX_PER_POINT;
    },
    yToPrice(y: number): number {
      return BASE_PRICE + (500 - y) / PX_PER_POINT;
    },
  };
}

function toScreen(pt: DrawingPoint, adapter: CoordinateAdapter): ScreenPoint {
  const sp = pointToScreen(pt, adapter, SAMPLE_CANDLES);
  if (!sp) throw new Error(`Failed to project point (${pt.timeSec}, ${pt.price})`);
  return sp;
}

const ALL_TOOLS: DrawingType[] = [
  'trendline',
  'ray',
  'horizontal_line',
  'horizontal_ray',
  'vertical_line',
  'rectangle',
  'fib_retracement',
  'long_position',
  'short_position',
  'price_range',
  'date_range',
  'date_price_range',
  'text',
];

function samplePointsForTool(tool: DrawingType): DrawingPoint[] {
  const t = (bar: number) => BASE_TIME_SEC + bar * STEP_SEC;
  const needed = getRequiredPointCount(tool);
  if (needed === 1) {
    return [{ timeSec: t(6), price: 24_050 }];
  }
  if (needed === 3) {
    return [
      { timeSec: t(4), price: 24_050 }, // entry
      { timeSec: t(12), price: tool === 'long_position' ? 24_120 : 23_980 }, // target
      { timeSec: t(12), price: tool === 'long_position' ? 24_010 : 24_090 }, // stop
    ];
  }
  return [
    { timeSec: t(4), price: 24_040 },
    { timeSec: t(12), price: 24_100 },
  ];
}

function sampleBodyHitScreen(tool: DrawingType, pts: DrawingPoint[], adapter: CoordinateAdapter): ScreenPoint {
  const p0 = toScreen(pts[0], adapter);
  if (pts.length === 1) {
    switch (tool) {
      case 'horizontal_line':
      case 'horizontal_ray':
        return { x: p0.x + 50, y: p0.y };
      case 'vertical_line':
        return { x: p0.x, y: p0.y + 40 };
      case 'text':
        return { x: p0.x + 28, y: p0.y - 10 };
      default:
        return p0;
    }
  }
  const p1 = toScreen(pts[1], adapter);
  if (tool === 'long_position' || tool === 'short_position') {
    return { x: (p0.x + p1.x) / 2, y: p0.y };
  }
  return { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
}

function createPlacedMachine(tool: DrawingType, adapter: CoordinateAdapter) {
  const machine = new DrawingInteractionMachine();
  machine.setSeriesContext('99926000', 'NSE', '5m');
  const pts = samplePointsForTool(tool);

  let res = machine.selectTool(tool);
  expect(res.activeTool).toBe(tool);
  expect(res.phase).toBe('idle');
  expect(res.lockChart).toBe(false);

  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i];
    const sp = toScreen(pt, adapter);
    res = machine.pointerDown(sp, pt, adapter, SAMPLE_CANDLES);
    if (i < pts.length - 1) {
      expect(res.phase).toBe('placing');
      expect(res.lockChart).toBe(true);
      // Release mouse after click 1: stays in placing cleanly until next click
      res = machine.pointerUp();
      expect(res.phase).toBe('placing');
      expect(res.lockChart).toBe(true);
      // Move cursor to preview
      const moveRes = machine.pointerMove({
        timeSec: pt.timeSec + STEP_SEC * 2,
        price: pt.price + 20,
      });
      expect(moveRes.preview).not.toBeNull();
      expect(moveRes.lockChart).toBe(true);
    }
  }

  expect(res.changedDrawings).toBe(true);
  expect(res.lockChart).toBe(false);
  expect(res.activeTool).toBe('cursor');
  expect(res.phase).toBe('selected');
  expect(machine.getDrawings()).toHaveLength(1);
  expect(machine.getDrawings()[0].type).toBe(tool);
  expect(machine.getDrawings()[0].points).toHaveLength(pts.length);

  return { machine, pts, drawing: machine.getDrawings()[0] };
}

describe('DrawingInteractionMachine — all 13 tools', () => {
  const adapter = makeAdapter();

  for (const tool of ALL_TOOLS) {
    describe(`tool: ${tool}`, () => {
      it('places cleanly, unlocks chart, and returns to idle on deselect', () => {
        const { machine } = createPlacedMachine(tool, adapter);
        // Click empty space far from the drawing to return cleanly to idle
        const emptyPt = { timeSec: BASE_TIME_SEC + 18 * STEP_SEC, price: 24_350 };
        const res = machine.pointerDown(toScreen(emptyPt, adapter), emptyPt, adapter, SAMPLE_CANDLES);
        expect(res.phase).toBe('idle');
        expect(res.selectedId).toBeNull();
        expect(res.lockChart).toBe(false);
        expect(res.activeTool).toBe('cursor');
      });

      it('drags anchor handle 0 and ends cleanly unlocked', () => {
        const { machine, pts } = createPlacedMachine(tool, adapter);
        const startPt = pts[0];
        const startScreen = toScreen(startPt, adapter);

        const down = machine.pointerDown(startScreen, startPt, adapter, SAMPLE_CANDLES);
        expect(down.phase).toBe('dragging');
        expect(down.lockChart).toBe(true);
        expect(down.consumed).toBe(true);

        const targetPt: DrawingPoint = {
          timeSec: startPt.timeSec + STEP_SEC * 2,
          price: startPt.price + 25,
        };
        const move = machine.pointerMove(targetPt);
        expect(move.phase).toBe('dragging');
        expect(move.lockChart).toBe(true);
        expect(move.transientDrawings?.[0].points[0]).toEqual(targetPt);

        const up = machine.pointerUp();
        expect(up.changedDrawings).toBe(true);
        expect(up.commitHistorySnapshot).not.toBeNull();
        expect(up.lockChart).toBe(false);
        expect(up.phase).toBe('selected');

        // Verify clicking away cleanly enters idle
        const empty = machine.escape();
        expect(empty.phase).toBe('idle');
        expect(empty.lockChart).toBe(false);
      });

      it('drags drawing body and translates all points cleanly', () => {
        const { machine, pts } = createPlacedMachine(tool, adapter);
        const bodyScreen = sampleBodyHitScreen(tool, pts, adapter);
        const startPt = screenToPoint(bodyScreen, adapter, SAMPLE_CANDLES, true);
        expect(startPt).not.toBeNull();

        const down = machine.pointerDown(bodyScreen, startPt!, adapter, SAMPLE_CANDLES);
        expect(down.phase).toBe('dragging');
        expect(down.lockChart).toBe(true);

        const dt = STEP_SEC * 2;
        const dp = 15;
        const movedPt: DrawingPoint = {
          timeSec: startPt!.timeSec + dt,
          price: startPt!.price + dp,
        };
        const move = machine.pointerMove(movedPt);
        expect(move.transientDrawings).not.toBeNull();
        const updatedPts = move.transientDrawings![0].points;
        expect(updatedPts).toHaveLength(pts.length);
        for (let i = 0; i < pts.length; i++) {
          expect(updatedPts[i].timeSec).toBe(pts[i].timeSec + dt);
          expect(updatedPts[i].price).toBeCloseTo(pts[i].price + dp, 2);
        }

        const up = machine.pointerUp();
        expect(up.changedDrawings).toBe(true);
        expect(up.lockChart).toBe(false);

        const esc = machine.escape();
        expect(esc.phase).toBe('idle');
        expect(esc.lockChart).toBe(false);
      });

      it('recovers cleanly to idle when released outside chart (pointerCancel & blur)', () => {
        const { machine, pts } = createPlacedMachine(tool, adapter);
        const handlePt = pts[0];
        const handleScreen = toScreen(handlePt, adapter);

        // Case A: pointerCancel mid-drag reverts position and enters idle
        machine.pointerDown(handleScreen, handlePt, adapter, SAMPLE_CANDLES);
        machine.pointerMove({ timeSec: handlePt.timeSec + STEP_SEC * 5, price: handlePt.price + 90 });
        const cancelRes = machine.pointerCancel();
        expect(cancelRes.phase).toBe('idle');
        expect(cancelRes.lockChart).toBe(false);
        expect(cancelRes.preview).toBeNull();
        expect(machine.getDrawings()[0].points[0]).toEqual(handlePt);

        // Case B: window blur mid-drag unlocks cleanly and enters idle
        machine.pointerDown(handleScreen, handlePt, adapter, SAMPLE_CANDLES);
        machine.pointerMove({ timeSec: handlePt.timeSec + STEP_SEC, price: handlePt.price + 10 });
        const blurRes = machine.blur();
        expect(blurRes.phase).toBe('idle');
        expect(blurRes.lockChart).toBe(false);
        expect(blurRes.selectedId).toBeNull();
      });

      it('exits cleanly to idle when pressing Esc mid-placement or cancelling', () => {
        const machine = new DrawingInteractionMachine();
        machine.setSeriesContext('99926000', 'NSE', '5m');
        const pts = samplePointsForTool(tool);

        machine.selectTool(tool);
        if (pts.length > 1) {
          // Place first point -> enters placing with chart locked
          const firstRes = machine.pointerDown(toScreen(pts[0], adapter), pts[0], adapter, SAMPLE_CANDLES);
          expect(firstRes.phase).toBe('placing');
          expect(firstRes.lockChart).toBe(true);

          // Press Esc mid-placement
          const escRes = machine.escape();
          expect(escRes.phase).toBe('idle');
          expect(escRes.activeTool).toBe('cursor');
          expect(escRes.lockChart).toBe(false);
          expect(escRes.preview).toBeNull();
          expect(machine.getDrawings()).toHaveLength(0);

          // Also verify pointerCancel mid-placement ends cleanly in idle
          machine.selectTool(tool);
          machine.pointerDown(toScreen(pts[0], adapter), pts[0], adapter, SAMPLE_CANDLES);
          const cancelRes = machine.pointerCancel();
          expect(cancelRes.phase).toBe('idle');
          expect(cancelRes.activeTool).toBe('cursor');
          expect(cancelRes.lockChart).toBe(false);
          expect(cancelRes.preview).toBeNull();
          expect(machine.getDrawings()).toHaveLength(0);
        } else {
          // 1-point tool: press Esc before clicking
          const escRes = machine.escape();
          expect(escRes.phase).toBe('idle');
          expect(escRes.activeTool).toBe('cursor');
          expect(escRes.lockChart).toBe(false);
          expect(machine.getDrawings()).toHaveLength(0);
        }
      });
    });
  }
});

describe('coordinate extrapolation beyond last/first candle', () => {
  const adapter = makeAdapter();

  it('extrapolates cleanly right of the last candle when xToTime returns null', () => {
    const rightWhitespaceX = (SAMPLE_CANDLES.length + 5) * PX_PER_BAR;
    expect(adapter.xToTime(rightWhitespaceX)).toBeNull();

    const pt = screenToPoint({ x: rightWhitespaceX, y: 400 }, adapter, SAMPLE_CANDLES, true);
    expect(pt).not.toBeNull();
    const expectedTimeSec = BASE_TIME_SEC + (SAMPLE_CANDLES.length + 5) * STEP_SEC;
    expect(pt!.timeSec).toBe(expectedTimeSec);
    expect(pt!.price).toBeCloseTo(24_100, 1);

    // Round-trip back to screen pixels must also succeed
    const projected = pointToScreen(pt!, adapter, SAMPLE_CANDLES);
    expect(projected).not.toBeNull();
    expect(projected!.x).toBeCloseTo(rightWhitespaceX, 1);
    expect(projected!.y).toBeCloseTo(400, 1);
  });

  it('extrapolates cleanly left of the first candle when xToTime returns null', () => {
    const leftWhitespaceX = -3 * PX_PER_BAR;
    expect(adapter.xToTime(leftWhitespaceX)).toBeNull();

    const pt = screenToPoint({ x: leftWhitespaceX, y: 450 }, adapter, SAMPLE_CANDLES, true);
    expect(pt).not.toBeNull();
    expect(pt!.timeSec).toBe(BASE_TIME_SEC - 3 * STEP_SEC);

    const projected = pointToScreen(pt!, adapter, SAMPLE_CANDLES);
    expect(projected).not.toBeNull();
    expect(projected!.x).toBeCloseTo(leftWhitespaceX, 1);
  });

  it('allows dragging a trendline endpoint into right whitespace without freezing', () => {
    const { machine, pts } = createPlacedMachine('trendline', adapter);
    machine.pointerDown(toScreen(pts[1], adapter), pts[1], adapter, SAMPLE_CANDLES);

    const futureX = (SAMPLE_CANDLES.length + 4) * PX_PER_BAR;
    const futurePt = screenToPoint({ x: futureX, y: 380 }, adapter, SAMPLE_CANDLES, true);
    expect(futurePt).not.toBeNull();

    // Magnet snap must leave extrapolated time untouched
    const snapped = applyMagnetSnap(futurePt!, SAMPLE_CANDLES, adapter);
    expect(snapped.timeSec).toBe(futurePt!.timeSec);

    const move = machine.pointerMove(snapped);
    expect(move.transientDrawings?.[0].points[1].timeSec).toBe(futurePt!.timeSec);
    const up = machine.pointerUp();
    expect(up.lockChart).toBe(false);
    expect(up.changedDrawings).toBe(true);
  });
});
