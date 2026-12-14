import type { Candle } from '../../shared/types.ts';
import type {
  DrawingLineStyle,
  DrawingRecord,
  ScreenPoint,
} from '../../shared/drawingTypes.ts';
import type { CoordinateAdapter } from './coords.ts';

export interface DrawingRenderContext {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  adapter: CoordinateAdapter;
  candles: readonly Candle[];
  selected: boolean;
}

export type ToolRenderer = (drawing: DrawingRecord, rc: DrawingRenderContext) => void;

export function applyLineStyle(ctx: CanvasRenderingContext2D, style: DrawingLineStyle): void {
  if (style === 'dashed') {
    ctx.setLineDash([6, 4]);
  } else if (style === 'dotted') {
    ctx.setLineDash([2, 3]);
  } else {
    ctx.setLineDash([]);
  }
}

export function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace('#', '');
  if (cleaned.length === 3) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (cleaned.length === 6) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return hex;
}

export function drawHandle(ctx: CanvasRenderingContext2D, p: ScreenPoint, strokeColor: string): void {
  ctx.save();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = '#0f0f0f';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = strokeColor;
  ctx.stroke();
  ctx.restore();
}

export function drawTagBox(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  bgColor: string,
  textColor = '#ffffff',
  align: 'left' | 'center' | 'right' = 'center'
): void {
  ctx.save();
  ctx.setLineDash([]);
  ctx.font = '500 11px "JetBrains Mono", monospace';
  const metrics = ctx.measureText(text);
  const padX = 6;
  const boxW = metrics.width + padX * 2;
  const boxH = 18;
  let left = x - boxW / 2;
  if (align === 'left') left = x;
  if (align === 'right') left = x - boxW;
  const top = y - boxH / 2;

  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.roundRect(left, top, boxW, boxH, 3);
  ctx.fill();

  ctx.fillStyle = textColor;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(text, left + padX, top + boxH / 2 + 0.5);
  ctx.restore();
}

export function formatPrice(price: number): string {
  return price.toFixed(2);
}

/** Draw a ray edge extending from p0 through p1 to the viewport boundary. */
export function extendRayToBounds(
  p0: ScreenPoint,
  p1: ScreenPoint,
  width: number,
  height: number
): ScreenPoint {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  if (dx === 0 && dy === 0) return p1;

  let tMax = Infinity;
  if (dx > 0) tMax = Math.min(tMax, (width - p0.x) / dx);
  if (dx < 0) tMax = Math.min(tMax, -p0.x / dx);
  if (dy > 0) tMax = Math.min(tMax, (height - p0.y) / dy);
  if (dy < 0) tMax = Math.min(tMax, -p0.y / dy);

  const t = Number.isFinite(tMax) && tMax > 0 ? tMax : 1;
  return { x: p0.x + dx * t, y: p0.y + dy * t };
}
