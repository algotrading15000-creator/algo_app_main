import type { ExchangeSegment, Timeframe } from './types.ts';

export type ChartType = 'candles' | 'bars' | 'line';

export type DrawingType =
  | 'trendline'
  | 'ray'
  | 'horizontal_line'
  | 'horizontal_ray'
  | 'vertical_line'
  | 'rectangle'
  | 'fib_retracement'
  | 'long_position'
  | 'short_position'
  | 'price_range'
  | 'date_range'
  | 'date_price_range'
  | 'text';

export type DrawingToolId = 'cursor' | DrawingType | 'eraser';

export type DrawingLineStyle = 'solid' | 'dashed' | 'dotted';

/** Coordinates snapped to candle UTC epoch seconds + price. */
export interface DrawingPoint {
  timeSec: number;
  price: number;
}

export interface FibLevel {
  level: number;
  color: string;
  enabled: boolean;
}

export interface DrawingStyle {
  color: string;
  lineWidth: number;
  lineStyle: DrawingLineStyle;
  fillColor?: string;
  fillOpacity?: number; // 0..1
  fibLevels?: FibLevel[];
  fontSize?: number;
}

export interface DrawingRecord {
  id: string;
  token: string;
  exchange: ExchangeSegment;
  timeframe: Timeframe;
  type: DrawingType;
  points: DrawingPoint[];
  style: DrawingStyle;
  text?: string;
  createdAtUtc: number;
  updatedAtUtc: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface DrawingHitResult {
  drawingId: string;
  handleIndex: number | null; // null = body hit, 0..N = specific anchor handle
  distance: number;
}

/** Strategy overlay layer types (strictly separate from user drawings). */
export interface OverlayZone {
  id?: string;
  startTimeSec: number;
  endTimeSec: number;
  topPrice: number;
  bottomPrice: number;
  fillColor: string;
  borderColor?: string;
  opacity?: number;
  label?: string;
}

export interface OverlayMarker {
  id?: string;
  timeSec: number;
  price: number;
  shape: 'arrow_up' | 'arrow_down' | 'circle' | 'square';
  color: string;
  label?: string;
  size?: number;
}

export interface OverlayLine {
  id?: string;
  startTimeSec: number;
  startPrice: number;
  endTimeSec: number;
  endPrice: number;
  color: string;
  lineWidth?: number;
  lineStyle?: DrawingLineStyle;
  label?: string;
}

export const DEFAULT_FIB_LEVELS: readonly FibLevel[] = [
  { level: 0, color: '#787b86', enabled: true },
  { level: 0.236, color: '#f23645', enabled: true },
  { level: 0.382, color: '#e0ad48', enabled: true },
  { level: 0.5, color: '#089981', enabled: true },
  { level: 0.618, color: '#2962ff', enabled: true },
  { level: 0.786, color: '#9c27b0', enabled: true },
  { level: 1, color: '#787b86', enabled: true },
];

export const DRAWING_COLORS = [
  '#d1d4dc',
  '#2962ff',
  '#089981',
  '#f23645',
  '#e0ad48',
  '#ab47bc',
  '#26c6da',
  '#787b86',
] as const;

export function getRequiredPointCount(type: DrawingType): number {
  switch (type) {
    case 'horizontal_line':
    case 'horizontal_ray':
    case 'vertical_line':
    case 'text':
      return 1;
    case 'long_position':
    case 'short_position':
      // Point 0 = Entry, Point 1 = Target, Point 2 = Stop (optional on create — auto-derived if 2-click)
      return 3;
    default:
      return 2;
  }
}

export function createDefaultDrawingStyle(type: DrawingType): DrawingStyle {
  switch (type) {
    case 'rectangle':
      return {
        color: '#2962ff',
        lineWidth: 1,
        lineStyle: 'solid',
        fillColor: '#2962ff',
        fillOpacity: 0.14,
      };
    case 'fib_retracement':
      return {
        color: '#787b86',
        lineWidth: 1,
        lineStyle: 'solid',
        fibLevels: DEFAULT_FIB_LEVELS.map((l) => ({ ...l })),
      };
    case 'long_position':
      return {
        color: '#089981',
        lineWidth: 1,
        lineStyle: 'solid',
        fillOpacity: 0.18,
      };
    case 'short_position':
      return {
        color: '#f23645',
        lineWidth: 1,
        lineStyle: 'solid',
        fillOpacity: 0.18,
      };
    case 'price_range':
    case 'date_range':
    case 'date_price_range':
      return {
        color: '#2962ff',
        lineWidth: 1,
        lineStyle: 'solid',
        fillColor: '#2962ff',
        fillOpacity: 0.12,
      };
    case 'text':
      return {
        color: '#d1d4dc',
        lineWidth: 1,
        lineStyle: 'solid',
        fontSize: 12,
      };
    default:
      return {
        color: '#2962ff',
        lineWidth: 2,
        lineStyle: 'solid',
      };
  }
}
