import { pointToScreen } from './coords.ts';
import {
  drawHandle,
  drawTagBox,
  hexToRgba,
  type ToolRenderer,
} from './basePrimitive.ts';

export const renderPriceRange: ToolRenderer = (drawing, rc) => {
  if (drawing.points.length < 2) return;
  const p0 = pointToScreen(drawing.points[0], rc.adapter, rc.candles);
  const p1 = pointToScreen(drawing.points[1], rc.adapter, rc.candles);
  if (!p0 || !p1) return;

  const diff = drawing.points[1].price - drawing.points[0].price;
  const pct = drawing.points[0].price !== 0 ? (diff / drawing.points[0].price) * 100 : 0;
  const isUp = diff >= 0;
  const tone = isUp ? '#089981' : '#f23645';

  const left = Math.min(p0.x, p1.x);
  const right = Math.max(p0.x, p1.x);
  const top = Math.min(p0.y, p1.y);
  const h = Math.abs(p1.y - p0.y);
  const midX = (left + right) / 2;

  const { ctx } = rc;
  ctx.save();
  ctx.fillStyle = hexToRgba(tone, 0.14);
  ctx.fillRect(left, top, Math.max(2, right - left), h);

  ctx.strokeStyle = tone;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(left, p0.y);
  ctx.lineTo(right, p0.y);
  ctx.moveTo(left, p1.y);
  ctx.lineTo(right, p1.y);
  ctx.moveTo(midX, p0.y);
  ctx.lineTo(midX, p1.y);
  ctx.stroke();

  // Arrow head
  const dir = p1.y >= p0.y ? 1 : -1;
  ctx.beginPath();
  ctx.moveTo(midX - 4, p1.y - 6 * dir);
  ctx.lineTo(midX, p1.y);
  ctx.lineTo(midX + 4, p1.y - 6 * dir);
  ctx.stroke();

  const label = `${isUp ? '+' : ''}${diff.toFixed(2)} (${isUp ? '+' : ''}${pct.toFixed(2)}%)`;
  drawTagBox(ctx, label, midX, p1.y + (dir > 0 ? 14 : -14), tone, '#ffffff', 'center');
  ctx.restore();

  if (rc.selected) {
    drawHandle(ctx, p0, tone);
    drawHandle(ctx, p1, tone);
  }
};
