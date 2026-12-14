import { pointToScreen } from './coords.ts';
import { drawHandle, hexToRgba, type ToolRenderer } from './basePrimitive.ts';

export const renderTextLabel: ToolRenderer = (drawing, rc) => {
  if (drawing.points.length < 1) return;
  const p0 = pointToScreen(drawing.points[0], rc.adapter, rc.candles);
  if (!p0) return;

  const text = drawing.text?.trim() || 'Label';
  const fontSize = drawing.style.fontSize ?? 12;
  const { ctx } = rc;

  ctx.save();
  ctx.font = `500 ${fontSize}px "Manrope", sans-serif`;
  const metrics = ctx.measureText(text);
  const padX = 8;
  const padY = 5;
  const boxW = metrics.width + padX * 2;
  const boxH = fontSize + padY * 2;
  const left = p0.x;
  const top = p0.y - boxH;

  ctx.fillStyle = hexToRgba('#1c1c1c', 0.9);
  ctx.strokeStyle = rc.selected ? drawing.style.color : '#2a2a2a';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(left, top, boxW, boxH, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = drawing.style.color;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(text, left + padX, top + boxH / 2 + 0.5);
  ctx.restore();

  if (rc.selected) {
    drawHandle(ctx, p0, drawing.style.color);
  }
};
