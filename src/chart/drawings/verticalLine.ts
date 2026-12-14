import { pointToScreen } from './coords.ts';
import { formatIST } from '../../shared/time.ts';
import { applyLineStyle, drawHandle, drawTagBox, type ToolRenderer } from './basePrimitive.ts';

export const renderVerticalLine: ToolRenderer = (drawing, rc) => {
  if (drawing.points.length < 1) return;
  const p0 = pointToScreen(drawing.points[0], rc.adapter, rc.candles);
  if (!p0) return;

  const { ctx, height } = rc;
  ctx.save();
  ctx.strokeStyle = drawing.style.color;
  ctx.lineWidth = drawing.style.lineWidth;
  applyLineStyle(ctx, drawing.style.lineStyle);
  ctx.beginPath();
  ctx.moveTo(p0.x, 0);
  ctx.lineTo(p0.x, height);
  ctx.stroke();
  ctx.restore();

  const label = formatIST(drawing.points[0].timeSec * 1000, {
    includeDate: false,
    includeSeconds: false,
  });
  drawTagBox(ctx, label, p0.x, height - 14, drawing.style.color, '#ffffff', 'center');

  if (rc.selected) {
    drawHandle(ctx, { x: p0.x, y: Math.min(Math.max(p0.y, 24), height - 24) }, drawing.style.color);
  }
};
