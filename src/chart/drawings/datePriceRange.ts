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

export const renderDatePriceRange: ToolRenderer = (drawing, rc) => {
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
  const bottom = Math.max(p0.y, p1.y);
  const midX = (left + right) / 2;
  const midY = (top + bottom) / 2;

  const bars = Math.abs(countBarsBetween(rc.candles, drawing.points[0].timeSec, drawing.points[1].timeSec));
  const duration = formatDurationCompact(drawing.points[1].timeSec - drawing.points[0].timeSec);

  const { ctx } = rc;
  ctx.save();
  ctx.fillStyle = hexToRgba(tone, 0.14);
  ctx.fillRect(left, top, right - left, bottom - top);
  ctx.strokeStyle = tone;
  ctx.lineWidth = 1;
  ctx.strokeRect(left, top, right - left, bottom - top);

  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(midX, top);
  ctx.lineTo(midX, bottom);
  ctx.moveTo(left, midY);
  ctx.lineTo(right, midY);
  ctx.stroke();
  ctx.setLineDash([]);

  const priceLine = `${isUp ? '+' : ''}${diff.toFixed(2)} (${isUp ? '+' : ''}${pct.toFixed(2)}%)`;
  const timeLine = `${bars} bars · ${duration}`;
  const labelY = isUp ? top - 13 : bottom + 13;
  drawTagBox(ctx, `${priceLine} · ${timeLine}`, midX, labelY, tone, '#ffffff', 'center');
  ctx.restore();

  if (rc.selected) {
    drawHandle(ctx, p0, tone);
    drawHandle(ctx, p1, tone);
  }
};
