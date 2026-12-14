import { DEFAULT_FIB_LEVELS } from '../../shared/drawingTypes.ts';
import { pointToScreen } from './coords.ts';
import {
  applyLineStyle,
  drawHandle,
  formatPrice,
  hexToRgba,
  type ToolRenderer,
} from './basePrimitive.ts';

export const renderFibRetracement: ToolRenderer = (drawing, rc) => {
  if (drawing.points.length < 2) return;
  const p0 = pointToScreen(drawing.points[0], rc.adapter, rc.candles);
  const p1 = pointToScreen(drawing.points[1], rc.adapter, rc.candles);
  if (!p0 || !p1) return;

  const levels = (drawing.style.fibLevels ?? DEFAULT_FIB_LEVELS).filter((l) => l.enabled);
  if (levels.length === 0) return;

  const left = Math.min(p0.x, p1.x);
  const right = Math.max(p0.x, p1.x);
  const price0 = drawing.points[0].price;
  const price1 = drawing.points[1].price;
  const dy = p1.y - p0.y;
  const dPrice = price1 - price0;

  const { ctx } = rc;
  ctx.save();

  // Reference diagonal trend line
  ctx.strokeStyle = hexToRgba(drawing.style.color, 0.55);
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.stroke();

  const sorted = [...levels].sort((a, b) => a.level - b.level);

  // Subtle shaded bands between consecutive enabled levels
  for (let i = 0; i < sorted.length - 1; i++) {
    const yA = p0.y + dy * sorted[i].level;
    const yB = p0.y + dy * sorted[i + 1].level;
    ctx.fillStyle = hexToRgba(sorted[i + 1].color, 0.06);
    ctx.fillRect(left, Math.min(yA, yB), Math.max(2, right - left), Math.abs(yB - yA));
  }

  // Horizontal level lines + labels
  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.textBaseline = 'bottom';
  applyLineStyle(ctx, drawing.style.lineStyle);

  for (const lvl of sorted) {
    const y = p0.y + dy * lvl.level;
    const lvlPrice = price0 + dPrice * lvl.level;
    ctx.strokeStyle = lvl.color;
    ctx.lineWidth = drawing.style.lineWidth;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();

    ctx.fillStyle = lvl.color;
    ctx.fillText(`${lvl.level} (${formatPrice(lvlPrice)})`, left + 4, y - 3);
  }

  ctx.restore();

  if (rc.selected) {
    drawHandle(ctx, p0, drawing.style.color);
    drawHandle(ctx, p1, drawing.style.color);
  }
};
