import type { Candle } from '../../shared/types.ts';
import type {
  DrawingHitResult,
  DrawingRecord,
  ScreenPoint,
} from '../../shared/drawingTypes.ts';
import { pointToScreen, type CoordinateAdapter } from './coords.ts';

export const HANDLE_HIT_RADIUS_PX = 8;
export const BODY_HIT_TOLERANCE_PX = 7;

export function distancePointToPoint(a: ScreenPoint, b: ScreenPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Shortest distance from point P to finite line segment AB. */
export function distanceToSegment(
  p: ScreenPoint,
  a: ScreenPoint,
  b: ScreenPoint
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return distancePointToPoint(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Shortest distance from point P to semi-infinite ray starting at A through B. */
export function distanceToRay(
  p: ScreenPoint,
  a: ScreenPoint,
  b: ScreenPoint
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return distancePointToPoint(p, a);
  const t = Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq);
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function pointInRect(
  p: ScreenPoint,
  a: ScreenPoint,
  b: ScreenPoint,
  pad = 0
): boolean {
  const minX = Math.min(a.x, b.x) - pad;
  const maxX = Math.max(a.x, b.x) + pad;
  const minY = Math.min(a.y, b.y) - pad;
  const maxY = Math.max(a.y, b.y) + pad;
  return p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY;
}

/** Compute screen positions of all draggable anchor handles for a drawing. */
export function getHandlePositions(
  drawing: DrawingRecord,
  adapter: CoordinateAdapter,
  candles?: readonly Candle[]
): (ScreenPoint | null)[] {
  return drawing.points.map((pt) => pointToScreen(pt, adapter, candles));
}

/** Hit-test a single drawing (handles first, then geometry body). */
export function hitTestSingleDrawing(
  drawing: DrawingRecord,
  pointer: ScreenPoint,
  adapter: CoordinateAdapter,
  candles?: readonly Candle[]
): DrawingHitResult | null {
  const handles = getHandlePositions(drawing, adapter, candles);

  // 1. Check anchor handles first for crisp reshaping.
  for (let i = 0; i < handles.length; i++) {
    const h = handles[i];
    if (!h) continue;
    const d = distancePointToPoint(pointer, h);
    if (d <= HANDLE_HIT_RADIUS_PX) {
      return { drawingId: drawing.id, handleIndex: i, distance: d };
    }
  }

  const p0 = handles[0];
  const p1 = handles[1];
  const p2 = handles[2];

  switch (drawing.type) {
    case 'horizontal_line': {
      if (!p0) return null;
      const d = Math.abs(pointer.y - p0.y);
      return d <= BODY_HIT_TOLERANCE_PX
        ? { drawingId: drawing.id, handleIndex: null, distance: d }
        : null;
    }

    case 'horizontal_ray': {
      if (!p0) return null;
      if (pointer.x < p0.x - HANDLE_HIT_RADIUS_PX) return null;
      const d = Math.abs(pointer.y - p0.y);
      return d <= BODY_HIT_TOLERANCE_PX
        ? { drawingId: drawing.id, handleIndex: null, distance: d }
        : null;
    }

    case 'vertical_line': {
      if (!p0) return null;
      const d = Math.abs(pointer.x - p0.x);
      return d <= BODY_HIT_TOLERANCE_PX
        ? { drawingId: drawing.id, handleIndex: null, distance: d }
        : null;
    }

    case 'trendline': {
      if (!p0 || !p1) return null;
      const d = distanceToSegment(pointer, p0, p1);
      return d <= BODY_HIT_TOLERANCE_PX
        ? { drawingId: drawing.id, handleIndex: null, distance: d }
        : null;
    }

    case 'ray': {
      if (!p0 || !p1) return null;
      const d = distanceToRay(pointer, p0, p1);
      return d <= BODY_HIT_TOLERANCE_PX
        ? { drawingId: drawing.id, handleIndex: null, distance: d }
        : null;
    }

    case 'rectangle':
    case 'price_range':
    case 'date_range':
    case 'date_price_range': {
      if (!p0 || !p1) return null;
      if (pointInRect(pointer, p0, p1, BODY_HIT_TOLERANCE_PX)) {
        const cx = (p0.x + p1.x) / 2;
        const cy = (p0.y + p1.y) / 2;
        return {
          drawingId: drawing.id,
          handleIndex: null,
          distance: Math.hypot(pointer.x - cx, pointer.y - cy),
        };
      }
      return null;
    }

    case 'fib_retracement': {
      if (!p0 || !p1) return null;
      const minX = Math.min(p0.x, p1.x) - 4;
      const maxX = Math.max(p0.x, p1.x) + 4;
      if (pointer.x < minX || pointer.x > maxX) return null;
      const levels = drawing.style.fibLevels?.filter((l) => l.enabled) ?? [];
      const dy = p1.y - p0.y;
      let best = Infinity;
      for (const lvl of levels) {
        const ly = p0.y + dy * lvl.level;
        best = Math.min(best, Math.abs(pointer.y - ly));
      }
      if (best <= BODY_HIT_TOLERANCE_PX) {
        return { drawingId: drawing.id, handleIndex: null, distance: best };
      }
      // Also allow grabbing near the diagonal reference
      const diag = distanceToSegment(pointer, p0, p1);
      return diag <= BODY_HIT_TOLERANCE_PX
        ? { drawingId: drawing.id, handleIndex: null, distance: diag }
        : null;
    }

    case 'long_position':
    case 'short_position': {
      if (!p0 || !p1) return null;
      const stopPt = p2 ?? { x: p1.x, y: p0.y + (p0.y - p1.y) * 0.5 };
      const minX = Math.min(p0.x, p1.x);
      const maxX = Math.max(p0.x, p1.x);
      const minY = Math.min(p0.y, p1.y, stopPt.y);
      const maxY = Math.max(p0.y, p1.y, stopPt.y);
      if (
        pointer.x >= minX - BODY_HIT_TOLERANCE_PX &&
        pointer.x <= maxX + BODY_HIT_TOLERANCE_PX &&
        pointer.y >= minY - BODY_HIT_TOLERANCE_PX &&
        pointer.y <= maxY + BODY_HIT_TOLERANCE_PX
      ) {
        return { drawingId: drawing.id, handleIndex: null, distance: Math.abs(pointer.y - p0.y) };
      }
      return null;
    }

    case 'text': {
      if (!p0) return null;
      const textWidth = Math.max(60, (drawing.text?.length ?? 4) * 7.5 + 18);
      const hitRect =
        pointer.x >= p0.x - 8 &&
        pointer.x <= p0.x + textWidth &&
        pointer.y >= p0.y - 24 &&
        pointer.y <= p0.y + 8;
      return hitRect
        ? { drawingId: drawing.id, handleIndex: null, distance: distancePointToPoint(pointer, p0) }
        : null;
    }
  }
}

/** Hit-test all drawings from topmost (last drawn) down to bottom. */
export function hitTestDrawings(
  drawings: readonly DrawingRecord[],
  pointer: ScreenPoint,
  adapter: CoordinateAdapter,
  candles?: readonly Candle[]
): DrawingHitResult | null {
  for (let i = drawings.length - 1; i >= 0; i--) {
    const hit = hitTestSingleDrawing(drawings[i], pointer, adapter, candles);
    if (hit) return hit;
  }
  return null;
}
