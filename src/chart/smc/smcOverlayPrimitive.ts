import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import type {
  SessionMarker,
  SmcDetection,
  SmcVisibilityOptions,
} from '../../smc-core/types.ts';
import { DEFAULT_SMC_VISIBILITY } from '../../smc-core/types.ts';

type RenderTarget = Parameters<IPrimitivePaneRenderer['draw']>[0];

export interface SmcHitTarget {
  detection: SmcDetection;
  x: number;
  y: number;
  kind: 'marker' | 'line';
  x1?: number;
  x2?: number;
}

const COLOR_BULL = '#10b981';
const COLOR_BEAR = '#f23645';
const COLOR_EQ = '#94a3b8';
const COLOR_FIRST = '#ffffff';
const COLOR_INITIAL_BREAK = '#ffffff';
const COLOR_OPPOSITE_BREAK = '#f59e0b';
const COLOR_SESSION_LINE = 'rgba(148, 163, 184, 0.25)';
const COLOR_SESSION_TEXT = '#787b86';

function toTime(utcMs: number): UTCTimestamp {
  return Math.floor(utcMs / 1000) as UTCTimestamp;
}

function getSwingColor(detection: SmcDetection): string {
  switch (detection.type) {
    case 'HH':
    case 'HL':
      return COLOR_BULL;
    case 'LH':
    case 'LL':
      return COLOR_BEAR;
    case 'EQH':
    case 'EQL':
      return COLOR_EQ;
    case 'FIRST_HIGH':
    case 'FIRST_LOW':
    default:
      return COLOR_FIRST;
  }
}

function getBosColor(detection: SmcDetection): string {
  if (detection.type === 'INITIAL_BREAK') return COLOR_INITIAL_BREAK;
  if (detection.type === 'OPPOSITE_BREAK') return COLOR_OPPOSITE_BREAK;
  return detection.direction === 'bullish' ? COLOR_BULL : COLOR_BEAR;
}

/**
 * Lightweight Charts v5 ISeriesPrimitive rendering:
 * - Vertical session open lines with date labels
 * - Swing labels (HH, HL, LH, LL, EQH, EQL, first high, first low)
 * - Optional dotted confirmation connectors (swing candle -> confirming candle)
 * - BOS (dashed emerald/red), INITIAL_BREAK (dotted white), OPPOSITE_BREAK (dotted orange)
 */
export class SmcOverlayPrimitive implements ISeriesPrimitive<Time> {
  private attachedParam: SeriesAttachedParameter<Time> | null = null;
  private detections: readonly SmcDetection[] = [];
  private sessionMarkers: readonly SessionMarker[] = [];
  private visibility: SmcVisibilityOptions = { ...DEFAULT_SMC_VISIBILITY };
  private confirmPriceByTime = new Map<number, number>();
  private hitTargets: SmcHitTarget[] = [];
  private hoveredId: string | null = null;
  private readonly paneView: IPrimitivePaneView;

  constructor() {
    const renderer: IPrimitivePaneRenderer = {
      draw: (target: RenderTarget) => this.draw(target),
    };
    this.paneView = {
      zOrder: () => 'top',
      renderer: () => renderer,
    };
  }

  attached(param: SeriesAttachedParameter<Time>): void {
    this.attachedParam = param;
  }

  detached(): void {
    this.attachedParam = null;
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.paneView];
  }

  setData(params: {
    detections: readonly SmcDetection[];
    sessionMarkers: readonly SessionMarker[];
    visibility: SmcVisibilityOptions;
    candleClosesByTime?: ReadonlyMap<number, number>;
  }): void {
    this.detections = params.detections;
    this.sessionMarkers = params.sessionMarkers;
    this.visibility = params.visibility;
    this.confirmPriceByTime = new Map(params.candleClosesByTime ?? []);
    this.attachedParam?.requestUpdate();
  }

  setHoveredId(id: string | null): void {
    if (this.hoveredId === id) return;
    this.hoveredId = id;
    this.attachedParam?.requestUpdate();
  }

  hitTestDetection(x: number, y: number): SmcHitTarget | null {
    // Check swing text markers first (tightest targets)
    let best: SmcHitTarget | null = null;
    let bestDist = Infinity;

    for (const t of this.hitTargets) {
      if (t.kind === 'marker') {
        const dx = Math.abs(x - t.x);
        const dy = Math.abs(y - t.y);
        if (dx <= 26 && dy <= 14) {
          const d = Math.hypot(dx, dy);
          if (d < bestDist) {
            bestDist = d;
            best = t;
          }
        }
      }
    }
    if (best) return best;

    // Check horizontal break lines
    for (const t of this.hitTargets) {
      if (t.kind === 'line' && t.x1 !== undefined && t.x2 !== undefined) {
        const minX = Math.min(t.x1, t.x2) - 8;
        const maxX = Math.max(t.x1, t.x2) + 8;
        if (x >= minX && x <= maxX && Math.abs(y - t.y) <= 8) {
          const d = Math.abs(y - t.y);
          if (d < bestDist) {
            bestDist = d;
            best = t;
          }
        }
      }
    }

    return best;
  }

  private draw(target: RenderTarget): void {
    const param = this.attachedParam;
    if (!param) return;

    const { chart, series } = param;
    const timeScale = chart.timeScale();
    const newHitTargets: SmcHitTarget[] = [];

    target.useMediaCoordinateSpace((scope) => {
      const ctx = scope.context;
      const width = scope.mediaSize.width;
      const height = scope.mediaSize.height;
      ctx.save();

      // 1. Session vertical lines with date label
      if (this.visibility.sessionLines && this.sessionMarkers.length > 0) {
        ctx.strokeStyle = COLOR_SESSION_LINE;
        ctx.fillStyle = COLOR_SESSION_TEXT;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';

        for (const marker of this.sessionMarkers) {
          const x = timeScale.timeToCoordinate(toTime(marker.openUtc));
          if (x === null || x < -40 || x > width + 40) continue;
          ctx.beginPath();
          ctx.moveTo(Math.round(x) + 0.5, 0);
          ctx.lineTo(Math.round(x) + 0.5, height);
          ctx.stroke();

          ctx.fillText(marker.label, Math.round(x) + 4, 34);
        }
        ctx.setLineDash([]);
      }

      // 2. BOS, INITIAL_BREAK, OPPOSITE_BREAK lines
      for (const det of this.detections) {
        if (det.detectorId !== 'bos') continue;
        if (det.type === 'BOS' && !this.visibility.bos) continue;
        if (
          (det.type === 'INITIAL_BREAK' || det.type === 'OPPOSITE_BREAK') &&
          !this.visibility.initialAndOppositeBreaks
        ) {
          continue;
        }

        const x1 = timeScale.timeToCoordinate(toTime(det.formingTime));
        const x2 = timeScale.timeToCoordinate(toTime(det.confirmedTime));
        const y = series.priceToCoordinate(det.price);
        if (x1 === null || x2 === null || y === null) continue;
        if (Math.max(x1, x2) < -60 || Math.min(x1, x2) > width + 60) continue;
        if (y < -40 || y > height + 40) continue;

        const isHovered = this.hoveredId === det.id;
        const color = getBosColor(det);
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = isHovered ? 2.2 : 1.3;

        if (det.type === 'BOS') {
          ctx.setLineDash([5, 4]);
        } else {
          ctx.setLineDash([2, 3]);
        }

        const yLine = Math.round(y) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x1, yLine);
        ctx.lineTo(x2, yLine);
        ctx.stroke();
        ctx.setLineDash([]);

        // Small endpoint tick on breaking candle
        ctx.beginPath();
        ctx.arc(x2, yLine, isHovered ? 3.5 : 2.3, 0, Math.PI * 2);
        ctx.fill();

        // Label centered over the break segment
        const midX = (x1 + x2) / 2;
        ctx.font = `${isHovered ? '700' : '600'} 10px ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        const isUp = det.direction === 'bullish';
        ctx.textBaseline = isUp ? 'bottom' : 'top';
        const labelY = isUp ? yLine - 3 : yLine + 3;

        // Subtle dark halo behind text for readability on dark chart
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(15, 15, 15, 0.88)';
        ctx.strokeText(det.label, midX, labelY);
        ctx.fillText(det.label, midX, labelY);

        newHitTargets.push({
          detection: det,
          x: midX,
          y: yLine,
          kind: 'line',
          x1,
          x2,
        });
      }

      // 3. Swings: optional dotted confirmation connector + text markers
      if (this.visibility.swings || this.visibility.confirmationConnectors) {
        for (const det of this.detections) {
          if (det.detectorId !== 'swings') continue;
          const x = timeScale.timeToCoordinate(toTime(det.formingTime));
          const y = series.priceToCoordinate(det.price);
          if (x === null || y === null) continue;
          if (x < -80 || x > width + 80) continue;
          if (y < -60 || y > height + 60) continue;

          const color = getSwingColor(det);
          const isHovered = this.hoveredId === det.id;

          if (this.visibility.confirmationConnectors) {
            const xConf = timeScale.timeToCoordinate(toTime(det.confirmedTime));
            const confPrice = this.confirmPriceByTime.get(det.confirmedTime);
            const yConf =
              confPrice !== undefined ? series.priceToCoordinate(confPrice) : y;
            if (xConf !== null && yConf !== null) {
              ctx.save();
              ctx.strokeStyle = color;
              ctx.globalAlpha = isHovered ? 0.85 : 0.32;
              ctx.lineWidth = isHovered ? 1.4 : 1;
              ctx.setLineDash([2, 3]);
              ctx.beginPath();
              ctx.moveTo(x, y);
              ctx.lineTo(xConf, yConf);
              ctx.stroke();
              ctx.restore();
            }
          }

          if (this.visibility.swings) {
            const isHigh = det.swingKind === 'high';
            const labelY = isHigh ? y - 10 : y + 10;

            ctx.font = `${isHovered ? '700' : '600'} 10px ui-sans-serif, system-ui, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = isHigh ? 'bottom' : 'top';

            // Small dot at the swing wick tip
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(x, y, isHovered ? 3.2 : 1.9, 0, Math.PI * 2);
            ctx.fill();

            // Halo + text label
            ctx.lineWidth = 3;
            ctx.strokeStyle = 'rgba(15, 15, 15, 0.9)';
            ctx.strokeText(det.label, x, labelY);
            ctx.fillStyle = color;
            ctx.fillText(det.label, x, labelY);

            newHitTargets.push({
              detection: det,
              x,
              y: isHigh ? labelY - 5 : labelY + 5,
              kind: 'marker',
            });
          }
        }
      }

      ctx.restore();
    });

    this.hitTargets = newHitTargets;
  }
}
