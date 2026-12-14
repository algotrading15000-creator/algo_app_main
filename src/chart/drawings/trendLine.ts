import { pointToScreen } from './coords.ts';
import { applyLineStyle, drawHandle, type ToolRenderer } from './basePrimitive.ts';

export const renderTrendLine: ToolRenderer = (drawing, rc) => {
  if (drawing.points.length < 2) return;
  const p0 = pointToScreen(drawing.points[0], rc.adapter, rc.candles);
  const p1 = pointToScreen(drawing.points[1], rc.adapter, rc.candles);
  if (!p0 || !p1) return;

  const { ctx } = rc;
  ctx.save();
  ctx.strokeStyle = drawing.style.color;
  ctx.lineWidth = drawing.style.lineWidth;
  applyLineStyle(ctx, drawing.style.lineStyle);
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.stroke();
  ctx.restore();

  if (rc.selected) {
    drawHandle(ctx, p0, drawing.style.color);
    drawHandle(ctx, p1, drawing.style.color);
  }
};
