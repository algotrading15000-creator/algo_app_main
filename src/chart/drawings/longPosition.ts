import { pointToScreen } from './coords.ts';
import {
  drawHandle,
  drawTagBox,
  formatPrice,
  hexToRgba,
  type ToolRenderer,
} from './basePrimitive.ts';

export const renderLongPosition: ToolRenderer = (drawing, rc) => {
  if (drawing.points.length < 2) return;
  const entry = drawing.points[0];
  const target = drawing.points[1];
  const stop =
    drawing.points[2] ?? {
      timeSec: target.timeSec,
      price: Number((entry.price - Math.abs(target.price - entry.price) * 0.5).toFixed(2)),
    };

  const pEntry = pointToScreen(entry, rc.adapter, rc.candles);
  const pTarget = pointToScreen(target, rc.adapter, rc.candles);
  const pStop = pointToScreen(stop, rc.adapter, rc.candles);
  if (!pEntry || !pTarget || !pStop) return;

  const left = Math.min(pEntry.x, pTarget.x);
  const right = Math.max(pEntry.x, pTarget.x);
  const boxW = Math.max(48, right - left);
  const fillOpacity = drawing.style.fillOpacity ?? 0.18;

  const reward = Math.abs(target.price - entry.price);
  const risk = Math.abs(entry.price - stop.price);
  const rr = risk > 0 ? reward / risk : 0;

  const { ctx } = rc;
  ctx.save();

  // Profit zone (Entry -> Target)
  const profitTop = Math.min(pEntry.y, pTarget.y);
  const profitH = Math.abs(pTarget.y - pEntry.y);
  ctx.fillStyle = hexToRgba('#089981', fillOpacity);
  ctx.fillRect(left, profitTop, boxW, profitH);

  // Loss zone (Entry -> Stop)
  const lossTop = Math.min(pEntry.y, pStop.y);
  const lossH = Math.abs(pStop.y - pEntry.y);
  ctx.fillStyle = hexToRgba('#f23645', fillOpacity);
  ctx.fillRect(left, lossTop, boxW, lossH);

  // Boundary lines
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#089981';
  ctx.beginPath();
  ctx.moveTo(left, pTarget.y);
  ctx.lineTo(left + boxW, pTarget.y);
  ctx.stroke();

  ctx.strokeStyle = '#f23645';
  ctx.beginPath();
  ctx.moveTo(left, pStop.y);
  ctx.lineTo(left + boxW, pStop.y);
  ctx.stroke();

  ctx.strokeStyle = '#d1d4dc';
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(left, pEntry.y);
  ctx.lineTo(left + boxW, pEntry.y);
  ctx.stroke();
  ctx.setLineDash([]);

  // Labels
  drawTagBox(
    ctx,
    `LONG R:R ${rr.toFixed(2)}`,
    left + boxW / 2,
    pEntry.y,
    '#2a2a2a',
    '#d1d4dc',
    'center'
  );
  drawTagBox(ctx, `T ${formatPrice(target.price)} (+${reward.toFixed(2)})`, left + 4, pTarget.y - 10, '#089981', '#ffffff', 'left');
  drawTagBox(ctx, `SL ${formatPrice(stop.price)} (-${risk.toFixed(2)})`, left + 4, pStop.y + 10, '#f23645', '#ffffff', 'left');

  ctx.restore();

  if (rc.selected) {
    drawHandle(ctx, pEntry, '#d1d4dc');
    drawHandle(ctx, pTarget, '#089981');
    drawHandle(ctx, pStop, '#f23645');
  }
};
