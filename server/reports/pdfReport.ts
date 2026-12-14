import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import type {
  AccountSummary,
  EquitySnapshot,
  PositionRecord,
  RiskEventRecord,
  TradeRecord,
} from '../../src/shared/paperTypes.ts';
import type { DataSource } from '../../src/shared/types.ts';
import {
  formatDateKeyIST,
  formatINR,
  formatPercent,
  formatSignedINR,
  formatTimeIST,
  formatDateTimeIST,
} from '../../src/shared/format.ts';

export interface DailyReportFeedHealth {
  dataSource: DataSource;
  wsConnected: boolean;
  lastTickUtc: number | null;
  gapCount: number;
  statusMessage: string;
}

export interface DailyReportPayload {
  dateIst: string; // YYYY-MM-DD
  generatedAtUtc: number;
  summary: AccountSummary;
  dayStartingEquity: number;
  closingEquity: number;
  dayPnl: number;
  dayPnlPct: number;
  dayRealizedPnl: number;
  dayUnrealizedPnl: number;
  dayCharges: number;
  trades: TradeRecord[];
  openPositions: PositionRecord[];
  riskEvents: RiskEventRecord[];
  overrideCount?: number;
  hasOverride?: boolean;
  equitySnapshots: EquitySnapshot[];
  feedHealth: DailyReportFeedHealth;
}

export interface DailyReportStats {
  tradeCount: number;
  closedTradeCount: number;
  winCount: number;
  lossCount: number;
  winRatePct: number;
  bestTradeNetPnl: number;
  worstTradeNetPnl: number;
  maxDrawdownAbs: number;
  maxDrawdownPct: number;
}

export function computeDailyReportStats(
  trades: TradeRecord[],
  equityCurve: { timestampUtc: number; equity: number }[],
  dayStartingEquity: number
): DailyReportStats {
  const closed = trades.filter((t) => t.action === 'CLOSE');
  const winCount = closed.filter((t) => t.netPnl > 0).length;
  const lossCount = closed.filter((t) => t.netPnl < 0).length;
  const winRatePct = closed.length > 0 ? (winCount / closed.length) * 100 : 0;

  let bestTradeNetPnl = 0;
  let worstTradeNetPnl = 0;
  if (closed.length > 0) {
    bestTradeNetPnl = Math.max(...closed.map((t) => t.netPnl));
    worstTradeNetPnl = Math.min(...closed.map((t) => t.netPnl));
  }

  let peak = dayStartingEquity > 0 ? dayStartingEquity : 0;
  let maxDrawdownAbs = 0;
  let maxDrawdownPct = 0;
  for (const pt of equityCurve) {
    if (pt.equity > peak) peak = pt.equity;
    const dd = peak - pt.equity;
    if (dd > maxDrawdownAbs) {
      maxDrawdownAbs = dd;
      maxDrawdownPct = peak > 0 ? (dd / peak) * 100 : 0;
    }
  }

  return {
    tradeCount: trades.length,
    closedTradeCount: closed.length,
    winCount,
    lossCount,
    winRatePct,
    bestTradeNetPnl,
    worstTradeNetPnl,
    maxDrawdownAbs,
    maxDrawdownPct,
  };
}

export function getReportFileName(dateIst: string): string {
  return `AlgoQuant-Daily-Report-${dateIst}.pdf`;
}

const DEJAVU_REGULAR = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const DEJAVU_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

function drawEquityCurve(
  doc: PDFKit.PDFDocument,
  points: { timestampUtc: number; equity: number }[],
  x: number,
  y: number,
  width: number,
  height: number,
  formatMoney: (n: number) => string,
  fontRegular: string,
  fontBold: string
): void {
  doc.save();
  doc.roundedRect(x, y, width, height, 4).fillAndStroke('#f8fafc', '#cbd5e1');

  const padLeft = 68;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 26;
  const plotX = x + padLeft;
  const plotY = y + padTop;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  if (points.length < 2) {
    doc
      .font(fontRegular)
      .fontSize(9)
      .fillColor('#64748b')
      .text(
        'Insufficient intraday equity snapshots to plot a curve.',
        x + 16,
        y + height / 2 - 6,
        { width: width - 32, align: 'center' }
      );
    doc.restore();
    return;
  }

  const values = points.map((p) => p.equity);
  let minVal = Math.min(...values);
  let maxVal = Math.max(...values);
  if (minVal === maxVal) {
    const pad = Math.max(100, Math.abs(minVal) * 0.01);
    minVal -= pad;
    maxVal += pad;
  } else {
    const pad = (maxVal - minVal) * 0.1;
    minVal -= pad;
    maxVal += pad;
  }

  const spanY = maxVal - minVal;
  const minX = points[0].timestampUtc;
  const maxX = points[points.length - 1].timestampUtc;
  const spanX = Math.max(1, maxX - minX);

  const mapX = (t: number) => plotX + ((t - minX) / spanX) * plotW;
  const mapY = (v: number) => plotY + plotH - ((v - minVal) / spanY) * plotH;

  // Gridlines + Y labels
  doc.lineWidth(0.5).strokeColor('#e2e8f0').fillColor('#475569').font(fontRegular).fontSize(7);
  const ticks = 4;
  for (let i = 0; i <= ticks; i++) {
    const val = minVal + (spanY * i) / ticks;
    const py = mapY(val);
    doc.moveTo(plotX, py).lineTo(plotX + plotW, py).stroke();
    doc.text(formatMoney(val), x + 4, py - 4, { width: padLeft - 8, align: 'right' });
  }

  // X labels (start, mid, end)
  const xLabelPoints = [points[0], points[Math.floor(points.length / 2)], points[points.length - 1]];
  doc.font(fontRegular).fontSize(7).fillColor('#475569');
  xLabelPoints.forEach((pt, idx) => {
    const px = mapX(pt.timestampUtc);
    const label = formatTimeIST(pt.timestampUtc);
    const align = idx === 0 ? 'left' : idx === 2 ? 'right' : 'center';
    const lx = idx === 0 ? px : idx === 2 ? px - 56 : px - 28;
    doc.text(label, lx, plotY + plotH + 6, { width: 56, align });
  });

  // Equity polyline
  const isUp = points[points.length - 1].equity >= points[0].equity;
  const strokeColor = isUp ? '#059669' : '#dc2626';

  doc.lineWidth(1.6).strokeColor(strokeColor);
  doc.moveTo(mapX(points[0].timestampUtc), mapY(points[0].equity));
  for (let i = 1; i < points.length; i++) {
    doc.lineTo(mapX(points[i].timestampUtc), mapY(points[i].equity));
  }
  doc.stroke();

  // Dots at start & end
  doc.fillColor(strokeColor);
  doc.circle(mapX(points[0].timestampUtc), mapY(points[0].equity), 2.2).fill();
  doc
    .circle(
      mapX(points[points.length - 1].timestampUtc),
      mapY(points[points.length - 1].equity),
      2.6
    )
    .fill();

  // Legend label
  doc
    .font(fontBold)
    .fontSize(7.5)
    .fillColor('#0f172a')
    .text(`Equity (${formatMoney(points[0].equity)} -> ${formatMoney(points[points.length - 1].equity)})`, plotX + 4, y + 5);

  doc.restore();
}

export async function generateDailyPdfReport(
  payload: DailyReportPayload,
  reportsDir: string
): Promise<{
  fileName: string;
  filePath: string;
  stats: DailyReportStats;
}> {
  if (!fs.existsSync(reportsDir)) {
    fs.mkdirSync(reportsDir, { recursive: true });
  }

  const fileName = getReportFileName(payload.dateIst);
  const filePath = path.join(reportsDir, fileName);

  // Build sorted equity curve starting with dayStartingEquity if needed
  const curve = payload.equitySnapshots
    .slice()
    .sort((a, b) => a.timestampUtc - b.timestampUtc)
    .map((s) => ({ timestampUtc: s.timestampUtc, equity: s.equity }));

  if (curve.length === 0) {
    curve.push(
      { timestampUtc: payload.generatedAtUtc - 60_000, equity: payload.dayStartingEquity },
      { timestampUtc: payload.generatedAtUtc, equity: payload.closingEquity }
    );
  } else if (curve.length === 1) {
    curve.unshift({
      timestampUtc: curve[0].timestampUtc - 60_000,
      equity: payload.dayStartingEquity,
    });
  }

  const stats = computeDailyReportStats(payload.trades, curve, payload.dayStartingEquity);

  const hasDejaVu = fs.existsSync(DEJAVU_REGULAR) && fs.existsSync(DEJAVU_BOLD);
  const fontRegular = hasDejaVu ? 'AlgoRegular' : 'Helvetica';
  const fontBold = hasDejaVu ? 'AlgoBold' : 'Helvetica-Bold';
  const money = (v: number) => (hasDejaVu ? formatINR(v) : formatINR(v).replace(/₹/g, 'Rs. '));
  const signedMoney = (v: number) =>
    hasDejaVu ? formatSignedINR(v) : formatSignedINR(v).replace(/₹/g, 'Rs. ');

  await new Promise<void>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 40,
      bufferPages: true,
      info: {
        Title: `AlgoQuant Daily Paper Trading Report - ${payload.dateIst}`,
        Author: 'AlgoQuant Local Terminal',
        Subject: 'Daily Paper Trading Report',
      },
    });

    if (hasDejaVu) {
      doc.registerFont('AlgoRegular', DEJAVU_REGULAR);
      doc.registerFont('AlgoBold', DEJAVU_BOLD);
    }

    const writeStream = fs.createWriteStream(filePath);
    writeStream.on('finish', resolve);
    writeStream.on('error', reject);
    doc.on('error', reject);

    doc.pipe(writeStream);

    const contentWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const leftX = doc.page.margins.left;

    const ensureSpace = (needed: number) => {
      if (doc.y + needed > doc.page.height - doc.page.margins.bottom - 28) {
        doc.addPage();
      }
    };

    const drawSectionHeading = (title: string) => {
      ensureSpace(34);
      doc.moveDown(0.7);
      const y = doc.y;
      doc.font(fontBold).fontSize(12).fillColor('#0f172a').text(title, leftX, y);
      doc
        .moveTo(leftX, y + 16)
        .lineTo(leftX + contentWidth, y + 16)
        .lineWidth(0.8)
        .strokeColor('#10b981')
        .stroke();
      doc.y = y + 22;
    };

    // Header
    const titleY = doc.y;
    doc
      .font(fontBold)
      .fontSize(18)
      .fillColor('#04130c')
      .text('AlgoQuant Daily Paper Trading Report', leftX, titleY);

    doc
      .font(fontRegular)
      .fontSize(9.5)
      .fillColor('#475569')
      .text(
        `Report Date: ${formatDateKeyIST(payload.dateIst)}   |   Generated: ${formatDateTimeIST(payload.generatedAtUtc, { includeZone: true })}   |   Source: ${payload.feedHealth.dataSource}`,
        leftX,
        doc.y + 4
      );
    doc.moveDown(0.5);

    // Summary section
    drawSectionHeading('Summary');

    const pnlColor = payload.dayPnl >= 0 ? '#059669' : '#dc2626';
    const cardW = (contentWidth - 18) / 4;
    const cardH = 44;
    const row1: { label: string; value: string; color?: string }[] = [
      { label: 'Starting Capital', value: money(payload.summary.startingCapital) },
      { label: 'Closing Equity', value: money(payload.closingEquity) },
      { label: 'Day P&L', value: `${signedMoney(payload.dayPnl)} (${formatPercent(payload.dayPnlPct)})`, color: pnlColor },
      { label: 'Total Charges', value: money(payload.dayCharges) },
    ];
    const row2: { label: string; value: string; color?: string }[] = [
      { label: 'Realised P&L', value: signedMoney(payload.dayRealizedPnl), color: payload.dayRealizedPnl >= 0 ? '#059669' : '#dc2626' },
      { label: 'Unrealised P&L', value: signedMoney(payload.dayUnrealizedPnl), color: payload.dayUnrealizedPnl >= 0 ? '#059669' : '#dc2626' },
      { label: 'Trades / Win Rate', value: `${stats.tradeCount} (${stats.winRatePct.toFixed(1)}%)` },
      { label: 'Max Drawdown', value: `${money(stats.maxDrawdownAbs)} (${stats.maxDrawdownPct.toFixed(2)}%)`, color: stats.maxDrawdownAbs > 0 ? '#dc2626' : '#0f172a' },
    ];

    const renderCardRow = (items: { label: string; value: string; color?: string }[]) => {
      const y = doc.y;
      items.forEach((item, idx) => {
        const cx = leftX + idx * (cardW + 6);
        doc.roundedRect(cx, y, cardW, cardH, 3).fillAndStroke('#f8fafc', '#e2e8f0');
        doc.font(fontRegular).fontSize(7.5).fillColor('#64748b').text(item.label, cx + 7, y + 7, { width: cardW - 14 });
        doc.font(fontBold).fontSize(9.5).fillColor(item.color ?? '#0f172a').text(item.value, cx + 7, y + 21, { width: cardW - 14 });
      });
      doc.y = y + cardH + 7;
    };

    renderCardRow(row1);
    renderCardRow(row2);

    const bestWorstY = doc.y;
    doc
      .font(fontRegular)
      .fontSize(8.5)
      .fillColor('#334155')
      .text(
        `Closed Trades: ${stats.closedTradeCount}  |  Wins: ${stats.winCount}  |  Losses: ${stats.lossCount}  |  Best Trade: ${signedMoney(stats.bestTradeNetPnl)}  |  Worst Trade: ${signedMoney(stats.worstTradeNetPnl)}`,
        leftX,
        bestWorstY
      );
    doc.y = bestWorstY + 14;

    const overrideEvents = payload.riskEvents.filter((ev) => ev.eventType === 'OVERRIDE');
    const overrideCount = payload.overrideCount ?? overrideEvents.length;
    const hasOverride = payload.hasOverride ?? overrideCount > 0;
    if (hasOverride) {
      ensureSpace(28);
      const ovY = doc.y;
      doc
        .roundedRect(leftX, ovY, contentWidth, 24, 3)
        .fillAndStroke('#fee2e2', '#dc2626');
      doc
        .font(fontBold)
        .fontSize(9)
        .fillColor('#991b1b')
        .text(
          `RISK OVERRIDE DAY: Circuit breaker was manually overridden ${overrideCount} time${overrideCount === 1 ? '' : 's'} today.`,
          leftX + 8,
          ovY + 7,
          { width: contentWidth - 16, align: 'center' }
        );
      doc.y = ovY + 30;
    }

    // Equity Curve
    drawSectionHeading('Equity Curve');
    ensureSpace(168);
    drawEquityCurve(doc, curve, leftX, doc.y, contentWidth, 155, money, fontRegular, fontBold);
    doc.y += 164;

    // Trades table
    drawSectionHeading('Trades');
    if (payload.trades.length === 0) {
      doc.font(fontRegular).fontSize(9).fillColor('#64748b').text('No paper trades executed on this date.', leftX, doc.y);
      doc.moveDown(0.5);
    } else {
      const cols = [
        { label: 'Time (IST)', w: 62, align: 'left' as const },
        { label: 'Symbol', w: 98, align: 'left' as const },
        { label: 'Side / Act', w: 62, align: 'left' as const },
        { label: 'Qty', w: 38, align: 'right' as const },
        { label: 'Price', w: 62, align: 'right' as const },
        { label: 'Gross P&L', w: 64, align: 'right' as const },
        { label: 'Charges', w: 56, align: 'right' as const },
        { label: 'Net P&L', w: contentWidth - 442, align: 'right' as const },
      ];

      const drawTradesHeader = () => {
        const hy = doc.y;
        doc.rect(leftX, hy, contentWidth, 17).fill('#0f172a');
        let cx = leftX;
        doc.font(fontBold).fontSize(7.5).fillColor('#f8fafc');
        for (const c of cols) {
          doc.text(c.label, cx + 3, hy + 5, { width: c.w - 6, align: c.align });
          cx += c.w;
        }
        doc.y = hy + 17;
      };

      drawTradesHeader();
      const sortedTrades = payload.trades.slice().sort((a, b) => a.executedAtUtc - b.executedAtUtc);
      sortedTrades.forEach((t, idx) => {
        if (doc.y + 16 > doc.page.height - doc.page.margins.bottom - 28) {
          doc.addPage();
          drawTradesHeader();
        }
        const ry = doc.y;
        if (idx % 2 === 1) {
          doc.rect(leftX, ry, contentWidth, 16).fill('#f1f5f9');
        }
        let cx = leftX;
        const vals = [
          formatTimeIST(t.executedAtUtc),
          t.symbol,
          `${t.side} ${t.action}`,
          String(t.quantityUnits),
          money(t.price),
          signedMoney(t.grossPnl),
          money(t.totalCharges),
          signedMoney(t.netPnl),
        ];
        vals.forEach((val, ci) => {
          const isNet = ci === 7;
          doc
            .font(isNet ? fontBold : fontRegular)
            .fontSize(7.1)
            .fillColor(isNet ? (t.netPnl >= 0 ? '#059669' : '#dc2626') : '#1e293b')
            .text(val, cx + 3, ry + 4, { width: cols[ci].w - 6, align: cols[ci].align, lineBreak: false });
          cx += cols[ci].w;
        });
        doc.y = ry + 16;
      });
    }

    // Open Positions
    drawSectionHeading('Open Positions');
    if (payload.openPositions.length === 0) {
      doc.font(fontRegular).fontSize(9).fillColor('#64748b').text('No open positions at report time.', leftX, doc.y);
      doc.moveDown(0.5);
    } else {
      const pCols = [
        { label: 'Symbol', w: 120, align: 'left' as const },
        { label: 'Side', w: 48, align: 'left' as const },
        { label: 'Qty', w: 46, align: 'right' as const },
        { label: 'Avg Entry', w: 72, align: 'right' as const },
        { label: 'LTP', w: 72, align: 'right' as const },
        { label: 'SL / Target', w: 80, align: 'right' as const },
        { label: 'Unrealised', w: contentWidth - 438, align: 'right' as const },
      ];
      const py = doc.y;
      doc.rect(leftX, py, contentWidth, 17).fill('#0f172a');
      let cx = leftX;
      doc.font(fontBold).fontSize(7.5).fillColor('#f8fafc');
      for (const c of pCols) {
        doc.text(c.label, cx + 3, py + 5, { width: c.w - 6, align: c.align });
        cx += c.w;
      }
      doc.y = py + 17;

      payload.openPositions.forEach((p, idx) => {
        ensureSpace(18);
        const ry = doc.y;
        if (idx % 2 === 1) doc.rect(leftX, ry, contentWidth, 16).fill('#f1f5f9');
        const slT = `${p.stopLossPrice ?? '-'} / ${p.targetPrice ?? '-'}`;
        const vals = [
          p.symbol,
          p.side,
          String(p.quantityUnits),
          money(p.avgEntryPrice),
          p.currentPrice === null ? '-' : money(p.currentPrice),
          slT,
          signedMoney(p.unrealizedPnl),
        ];
        let x2 = leftX;
        vals.forEach((val, ci) => {
          doc
            .font(ci === 6 ? fontBold : fontRegular)
            .fontSize(7.3)
            .fillColor(ci === 6 ? (p.unrealizedPnl >= 0 ? '#059669' : '#dc2626') : '#1e293b')
            .text(val, x2 + 3, ry + 4, { width: pCols[ci].w - 6, align: pCols[ci].align, lineBreak: false });
          x2 += pCols[ci].w;
        });
        doc.y = ry + 16;
      });
    }

    // Risk events
    drawSectionHeading('Risk events');
    if (payload.riskEvents.length === 0) {
      doc.font(fontRegular).fontSize(9).fillColor('#64748b').text('No circuit-breaker locks, overrides, or risk events recorded.', leftX, doc.y);
      doc.moveDown(0.5);
    } else {
      payload.riskEvents.forEach((ev) => {
        ensureSpace(22);
        const isAlert =
          ev.eventType === 'LOCK' ||
          ev.eventType === 'OVERRIDE' ||
          ev.eventType === 'KILL_SWITCH' ||
          ev.eventType === 'MAX_DAILY_LOSS';
        const metaParts: string[] = [];
        if (typeof ev.pnlAtEvent === 'number') {
          metaParts.push(`P&L: ${signedMoney(ev.pnlAtEvent)}`);
        }
        if (typeof ev.streakCount === 'number' && ev.streakCount > 0) {
          metaParts.push(`Streak: ${ev.streakCount}`);
        }
        const metaSuffix = metaParts.length > 0 ? ` (${metaParts.join(' | ')})` : '';
        doc
          .font(fontBold)
          .fontSize(8)
          .fillColor(isAlert ? '#b91c1c' : ev.eventType === 'AUTO_UNLOCK' ? '#059669' : '#334155')
          .text(`[${formatTimeIST(ev.createdAtUtc)}] ${ev.eventType}: `, leftX, doc.y, { continued: true });
        doc.font(fontRegular).fillColor('#334155').text(`${ev.message}${metaSuffix}`);
      });
    }

    // Data Source & Feed Health
    drawSectionHeading('Data Source & Feed Health');
    ensureSpace(58);
    const lastTickText = payload.feedHealth.lastTickUtc
      ? formatDateTimeIST(payload.feedHealth.lastTickUtc, { includeSeconds: true, includeZone: true })
      : 'None recorded';
    doc.font(fontRegular).fontSize(8.8).fillColor('#1e293b');
    doc.text(`Configured Data Source: ${payload.feedHealth.dataSource}`, leftX, doc.y);
    doc.text(`WebSocket Connected: ${payload.feedHealth.wsConnected ? 'Yes' : 'No'}`, leftX, doc.y + 2);
    doc.text(`Last Tick Time (IST): ${lastTickText}`, leftX, doc.y + 2);
    doc.text(`Recorded Feed Gaps: ${payload.feedHealth.gapCount}`, leftX, doc.y + 2);
    doc.text(`Status: ${payload.feedHealth.statusMessage}`, leftX, doc.y + 2);

    // Footer on every page
    const pageRange = doc.bufferedPageRange();
    for (let i = 0; i < pageRange.count; i++) {
      doc.switchToPage(pageRange.start + i);
      const footerY = doc.page.height - doc.page.margins.bottom - 14;
      doc
        .font(fontRegular)
        .fontSize(8)
        .fillColor('#64748b')
        .text(
          'Paper trading simulation. Not real trades.',
          leftX,
          footerY,
          { width: contentWidth - 70, align: 'left', lineBreak: false }
        );
      doc.text(`Page ${i + 1} of ${pageRange.count}`, leftX + contentWidth - 70, footerY, {
        width: 70,
        align: 'right',
        lineBreak: false,
      });
    }

    doc.end();
  });

  return { fileName, filePath, stats };
}
