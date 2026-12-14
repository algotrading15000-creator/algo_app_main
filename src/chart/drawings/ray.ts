import { pointToScreen } from './coords.ts';
import {
  applyLineStyle,
  drawHandle,
  extendRayToBounds,
  type ToolRenderer,
} from './basePrimitive.ts';

export const renderRay: ToolRenderer = (drawing, rc) => {
  if (drawing.points.length < 2) return;
  const p0 = pointToScreen(drawing.points[0], rc.adapter, rc.candles);
  const p1 = pointToScreen(drawing.points[1], rc.adapter, rc.candles);
  if (!p0 || !p1) return;

  const end = extendRayToBounds(p0, p1, rc.width, rc.height);
  const { ctx } = rc;
  ctx.save();
  ctx.strokeStyle = drawing.style.color;
  ctx.lineWidth = drawing.style.lineWidth;
  applyLineStyle(ctx, drawing.style.lineStyle);
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(end.x, end.y);
  ctx.stroke();
  ctx.restore();

  if (rc.selected) {
    drawHandle(ctx, p0, drawing.style.color);
    drawHandle(ctx, p1, drawing.style.color);
  }
};
