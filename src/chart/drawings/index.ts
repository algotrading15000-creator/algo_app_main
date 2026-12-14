import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  Logical,
  SeriesAttachedParameter,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import type { Candle } from '../../shared/types.ts';
import type { DrawingRecord, DrawingType } from '../../shared/drawingTypes.ts';
import type { CoordinateAdapter } from './coords.ts';
import type { ToolRenderer } from './basePrimitive.ts';
import { renderTrendLine } from './trendLine.ts';
import { renderRay } from './ray.ts';
import { renderHorizontalLine } from './horizontalLine.ts';
import { renderHorizontalRay } from './horizontalRay.ts';
import { renderVerticalLine } from './verticalLine.ts';
import { renderRectangle } from './rectangle.ts';
import { renderFibRetracement } from './fibRetracement.ts';
import { renderLongPosition } from './longPosition.ts';
import { renderShortPosition } from './shortPosition.ts';
import { renderPriceRange } from './priceRange.ts';
import { renderDateRange } from './dateRange.ts';
import { renderDatePriceRange } from './datePriceRange.ts';
import { renderTextLabel } from './textLabel.ts';

type RenderTarget = Parameters<IPrimitivePaneRenderer['draw']>[0];

export const TOOL_RENDERERS: Record<DrawingType, ToolRenderer> = {
  trendline: renderTrendLine,
  ray: renderRay,
  horizontal_line: renderHorizontalLine,
  horizontal_ray: renderHorizontalRay,
  vertical_line: renderVerticalLine,
  rectangle: renderRectangle,
  fib_retracement: renderFibRetracement,
  long_position: renderLongPosition,
  short_position: renderShortPosition,
  price_range: renderPriceRange,
  date_range: renderDateRange,
  date_price_range: renderDatePriceRange,
  text: renderTextLabel,
};

/**
 * Single Lightweight Charts v5 series primitive that renders all user drawings
 * (plus the active placement preview) in one canvas pass, throttled via rAF
 * for zero-jank updates while dragging or placing drawings over 5,000+ candles.
 */
export class DrawingManagerPrimitive implements ISeriesPrimitive<Time> {
  private attachedParam: SeriesAttachedParameter<Time> | null = null;
  private drawings: DrawingRecord[] = [];
  private preview: DrawingRecord | null = null;
  private selectedId: string | null = null;
  private hidden = false;
  private candles: readonly Candle[] = [];
  private rafId: number | null = null;
  private readonly paneView: IPrimitivePaneView;

  constructor() {
    const renderer: IPrimitivePaneRenderer = {
      draw: (target: RenderTarget) => this.drawAll(target),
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
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.attachedParam = null;
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.paneView];
  }

  setState(state: {
    drawings: DrawingRecord[];
    preview: DrawingRecord | null;
    selectedId: string | null;
    hidden: boolean;
    candles: readonly Candle[];
  }): void {
    this.drawings = state.drawings;
    this.preview = state.preview;
    this.selectedId = state.selectedId;
    this.hidden = state.hidden;
    this.candles = state.candles;
    this.scheduleUpdate();
  }

  /** Fast path: update only the active preview drawing or drag frame without allocating React state. */
  setTransientState(preview: DrawingRecord | null, drawingsOverride?: DrawingRecord[]): void {
    this.preview = preview;
    if (drawingsOverride) {
      this.drawings = drawingsOverride;
    }
    this.scheduleUpdate();
  }

  private scheduleUpdate(): void {
    if (!this.attachedParam) return;
    if (typeof requestAnimationFrame !== 'function') {
      this.attachedParam.requestUpdate();
      return;
    }
    if (this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.attachedParam?.requestUpdate();
    });
  }

  getCoordinateAdapter(): CoordinateAdapter | null {
    const param = this.attachedParam;
    if (!param) return null;
    const { chart, series } = param;
    const timeScale = chart.timeScale();
    return {
      timeToX: (timeSec) => timeScale.timeToCoordinate(timeSec as UTCTimestamp),
      priceToY: (price) => series.priceToCoordinate(price),
      xToTime: (x) => {
        const t = timeScale.coordinateToTime(x);
        return typeof t === 'number' ? t : null;
      },
      yToPrice: (y) => series.coordinateToPrice(y),
      logicalToX: (logical) => timeScale.logicalToCoordinate(logical as Logical),
      xToLogical: (x) => {
        const l = timeScale.coordinateToLogical(x);
        return typeof l === 'number' ? l : null;
      },
    };
  }

  private drawAll(target: RenderTarget): void {
    if (this.hidden) return;
    const adapter = this.getCoordinateAdapter();
    if (!adapter) return;

    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const ctx = context;
      const width = mediaSize.width;
      const height = mediaSize.height;

      for (const drawing of this.drawings) {
        const render = TOOL_RENDERERS[drawing.type];
        if (!render) continue;
        render(drawing, {
          ctx,
          width,
          height,
          adapter,
          candles: this.candles,
          selected: drawing.id === this.selectedId,
        });
      }

      if (this.preview) {
        const render = TOOL_RENDERERS[this.preview.type];
        if (render) {
          ctx.save();
          ctx.globalAlpha = 0.85;
          render(this.preview, {
            ctx,
            width,
            height,
            adapter,
            candles: this.candles,
            selected: true,
          });
          ctx.restore();
        }
      }
    });
  }
}
