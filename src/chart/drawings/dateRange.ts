import {
  countBarsBetween,
  formatDurationCompact,
  pointToScreen,
} from './coords.ts';
import {
  drawHandle,
  drawTagBox,
  hexToRgba,
  type ToolRenderer,
} from './basePrimitive.ts';

export const renderDateRange: ToolRenderer = (drawing, rc) => {
  if (drawing.points.length < 2) return;
  const p0 = pointToScreen(drawing.points[0], rc.adapter, rc.candles);
  const p1 = pointToScreen(drawing.points[1], rc.adapter, rc.candles);
  if (!p0 || !p1) return;

  const color = drawing.style.color;
  const left = Math.min(p0.x, p1.x);
  const right = Math.max(p0.x, p1.x);
  const top = Math.min(p0.y, p1.y);
  const h = Math.max(12, Math.abs(p1.y - p0.y));
  const midY = (p0.y + p1.y) / 2;

  const bars = Math.abs(countBarsBetween(rc.candles, drawing.points[0].timeSec, drawing.points[1].timeSec));
  const duration = formatDurationCompact(drawing.points[1].timeSec - drawing.points[0].timeSec);

  const { ctx } = rc;
  ctx.save();
  ctx.fillStyle = hexToRgba(color, 0.14);
  ctx.fillRect(left, top, right - left, h);

  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(p0.x, top);
  ctx.lineTo(p0.x, top + h);
  ctx.moveTo(p1.x, top);
  ctx.lineTo(p1.x, top + h);
  ctx.moveTo(p0.x, midY);
  ctx.lineTo(p1.x, midY);
  ctx.stroke();

  const dir = p1.x >= p0.x ? 1 : -1;
  ctx.beginPath();
  ctx.moveTo(p1.x - 6 * dir, midY - 4);
  ctx.lineTo(p1.x, midY);
  ctx.lineTo(p1.x - 6 * dir, midY + 4);
  ctx.stroke();

  drawTagBox(ctx, `${bars} bars · ${duration}`, (left + right) / 2, top - 12, color, '#ffffff', 'center');
  ctx.restore();

  if (rc.selected) {
    drawHandle(ctx, p0, color);
    drawHandle(ctx, p1, color);
  }
};
