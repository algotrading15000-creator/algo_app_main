import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import type {
  OverlayLine,
  OverlayMarker,
  OverlayZone,
} from '../../shared/drawingTypes.ts';
import { applyLineStyle, hexToRgba } from '../drawings/basePrimitive.ts';

type RenderTarget = Parameters<IPrimitivePaneRenderer['draw']>[0];

interface StoredZone extends OverlayZone {
  id: string;
}
interface StoredMarker extends OverlayMarker {
  id: string;
}
interface StoredLine extends OverlayLine {
  id: string;
}

/**
 * Separate, read-only Strategy Overlay Layer (ISeriesPrimitive).
 * Future strategy modules can call addZone / addMarker / addLine without
 * touching user drawings. Users cannot edit or delete overlays directly,
 * only toggle layer visibility via the "Strategy overlays" menu.
 *
 * Phase 2 contains zero built-in strategy overlays.
 */
export class StrategyOverlayLayer implements ISeriesPrimitive<Time> {
  private attachedParam: SeriesAttachedParameter<Time> | null = null;
  private zones = new Map<string, StoredZone>();
  private markers = new Map<string, StoredMarker>();
  private lines = new Map<string, StoredLine>();
  private visible = true;
  private idSeq = 1;
  private readonly paneView: IPrimitivePaneView;

  constructor() {
    const renderer: IPrimitivePaneRenderer = {
      draw: (target: RenderTarget) => this.draw(target),
    };
    this.paneView = {
      zOrder: () => 'bottom',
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

  private nextId(prefix: string, provided?: string): string {
    return provided && provided.trim().length > 0 ? provided : `${prefix}-${this.idSeq++}`;
  }

  addZone(zone: OverlayZone): string {
    const id = this.nextId('zone', zone.id);
    this.zones.set(id, { ...zone, id });
    this.attachedParam?.requestUpdate();
    return id;
  }

  addMarker(marker: OverlayMarker): string {
    const id = this.nextId('marker', marker.id);
    this.markers.set(id, { ...marker, id });
    this.attachedParam?.requestUpdate();
    return id;
  }

  addLine(line: OverlayLine): string {
    const id = this.nextId('line', line.id);
    this.lines.set(id, { ...line, id });
    this.attachedParam?.requestUpdate();
    return id;
  }

  remove(id: string): boolean {
    const deleted =
      this.zones.delete(id) || this.markers.delete(id) || this.lines.delete(id);
    if (deleted) {
      this.attachedParam?.requestUpdate();
    }
    return deleted;
  }

  clear(): void {
    this.zones.clear();
    this.markers.clear();
    this.lines.clear();
    this.attachedParam?.requestUpdate();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.attachedParam?.requestUpdate();
  }

  isVisible(): boolean {
    return this.visible;
  }

  getCounts(): { zones: number; markers: number; lines: number } {
    return {
      zones: this.zones.size,
      markers: this.markers.size,
      lines: this.lines.size,
    };
  }

  private draw(target: RenderTarget): void {
    if (!this.visible || !this.attachedParam) return;
    const { chart, series } = this.attachedParam;
    const timeScale = chart.timeScale();

    target.useMediaCoordinateSpace(({ context }) => {
      const ctx = context;

      // 1. Zones (e.g., future FVG / OB bands)
      for (const z of this.zones.values()) {
        const x0 = timeScale.timeToCoordinate(z.startTimeSec as UTCTimestamp);
        const x1 = timeScale.timeToCoordinate(z.endTimeSec as UTCTimestamp);
        const y0 = series.priceToCoordinate(z.topPrice);
        const y1 = series.priceToCoordinate(z.bottomPrice);
        if (x0 === null || x1 === null || y0 === null || y1 === null) continue;

        const left = Math.min(x0, x1);
        const top = Math.min(y0, y1);
        const w = Math.max(2, Math.abs(x1 - x0));
        const h = Math.max(2, Math.abs(y1 - y0));

        ctx.save();
        ctx.fillStyle = hexToRgba(z.fillColor, z.opacity ?? 0.16);
        ctx.fillRect(left, top, w, h);
        if (z.borderColor) {
          ctx.strokeStyle = z.borderColor;
          ctx.lineWidth = 1;
          ctx.strokeRect(left, top, w, h);
        }
        if (z.label) {
          ctx.font = '500 10px "JetBrains Mono", monospace';
          ctx.fillStyle = z.borderColor ?? z.fillColor;
          ctx.textBaseline = 'top';
          ctx.fillText(z.label, left + 4, top + 3);
        }
        ctx.restore();
      }

      // 2. Lines (e.g., future structure levels)
      for (const l of this.lines.values()) {
        const x0 = timeScale.timeToCoordinate(l.startTimeSec as UTCTimestamp);
        const x1 = timeScale.timeToCoordinate(l.endTimeSec as UTCTimestamp);
        const y0 = series.priceToCoordinate(l.startPrice);
        const y1 = series.priceToCoordinate(l.endPrice);
        if (x0 === null || x1 === null || y0 === null || y1 === null) continue;

        ctx.save();
        ctx.strokeStyle = l.color;
        ctx.lineWidth = l.lineWidth ?? 1;
        applyLineStyle(ctx, l.lineStyle ?? 'dashed');
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
        if (l.label) {
          ctx.font = '500 10px "JetBrains Mono", monospace';
          ctx.fillStyle = l.color;
          ctx.fillText(l.label, Math.min(x0, x1) + 4, y0 - 4);
        }
        ctx.restore();
      }

      // 3. Markers (e.g., future signals)
      for (const m of this.markers.values()) {
        const x = timeScale.timeToCoordinate(m.timeSec as UTCTimestamp);
        const y = series.priceToCoordinate(m.price);
        if (x === null || y === null) continue;
        const s = m.size ?? 6;

        ctx.save();
        ctx.fillStyle = m.color;
        ctx.beginPath();
        if (m.shape === 'circle') {
          ctx.arc(x, y, s, 0, Math.PI * 2);
        } else if (m.shape === 'square') {
          ctx.rect(x - s, y - s, s * 2, s * 2);
        } else if (m.shape === 'arrow_up') {
          ctx.moveTo(x, y - s);
          ctx.lineTo(x - s, y + s);
          ctx.lineTo(x + s, y + s);
          ctx.closePath();
        } else {
          ctx.moveTo(x, y + s);
          ctx.lineTo(x - s, y - s);
          ctx.lineTo(x + s, y - s);
          ctx.closePath();
        }
        ctx.fill();
        if (m.label) {
          ctx.font = '600 10px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.fillText(m.label, x, m.shape === 'arrow_up' ? y + s + 11 : y - s - 4);
        }
        ctx.restore();
      }
    });
  }
}
