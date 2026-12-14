import { pointToScreen } from './coords.ts';
import {
  applyLineStyle,
  drawHandle,
  drawTagBox,
  formatPrice,
  type ToolRenderer,
} from './basePrimitive.ts';

export const renderHorizontalRay: ToolRenderer = (drawing, rc) => {
  if (drawing.points.length < 1) return;
  const p0 = pointToScreen(drawing.points[0], rc.adapter, rc.candles);
  if (!p0) return;

  const { ctx, width } = rc;
  ctx.save();
  ctx.strokeStyle = drawing.style.color;
  ctx.lineWidth = drawing.style.lineWidth;
  applyLineStyle(ctx, drawing.style.lineStyle);
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(width, p0.y);
  ctx.stroke();
  ctx.restore();

  drawTagBox(ctx, formatPrice(drawing.points[0].price), width - 6, p0.y, drawing.style.color, '#ffffff', 'right');

  if (rc.selected) {
    drawHandle(ctx, p0, drawing.style.color);
  }
};
