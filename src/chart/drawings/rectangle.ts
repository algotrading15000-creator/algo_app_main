import { pointToScreen } from './coords.ts';
import {
  applyLineStyle,
  drawHandle,
  hexToRgba,
  type ToolRenderer,
} from './basePrimitive.ts';

export const renderRectangle: ToolRenderer = (drawing, rc) => {
  if (drawing.points.length < 2) return;
  const p0 = pointToScreen(drawing.points[0], rc.adapter, rc.candles);
  const p1 = pointToScreen(drawing.points[1], rc.adapter, rc.candles);
  if (!p0 || !p1) return;

  const left = Math.min(p0.x, p1.x);
  const top = Math.min(p0.y, p1.y);
  const w = Math.abs(p1.x - p0.x);
  const h = Math.abs(p1.y - p0.y);

  const fillColor = drawing.style.fillColor ?? drawing.style.color;
  const fillOpacity = drawing.style.fillOpacity ?? 0.14;

  const { ctx } = rc;
  ctx.save();
  if (fillOpacity > 0) {
    ctx.fillStyle = hexToRgba(fillColor, fillOpacity);
    ctx.fillRect(left, top, w, h);
  }
  ctx.strokeStyle = drawing.style.color;
  ctx.lineWidth = drawing.style.lineWidth;
  applyLineStyle(ctx, drawing.style.lineStyle);
  ctx.strokeRect(left, top, w, h);
  ctx.restore();

  if (rc.selected) {
    drawHandle(ctx, p0, drawing.style.color);
    drawHandle(ctx, p1, drawing.style.color);
  }
};
