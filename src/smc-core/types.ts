import type { Candle, Timeframe } from '../shared/types.ts';

export type SmcDirection = 'bullish' | 'bearish' | 'neutral';

export type DetectionStatus = 'active' | 'broken' | 'superseded';

export type SwingKind = 'high' | 'low';

export type SwingLabel =
  | 'HH'
  | 'HL'
  | 'LH'
  | 'LL'
  | 'EQH'
  | 'EQL'
  | 'FIRST_HIGH'
  | 'FIRST_LOW';

export type BosEventType = 'BOS' | 'INITIAL_BREAK' | 'OPPOSITE_BREAK';

export type SmcDetectionType = SwingLabel | BosEventType;

export type BosTrendState = 'UNDEFINED' | 'BULLISH' | 'BEARISH';

export type StructureTrend = 'Bullish' | 'Bearish' | 'Mixed/Undefined';

export interface SmcDetection {
  id: string;
  detectorId: string;
  type: SmcDetectionType;
  /** Human-readable short chart marker label */
  label: string;
  direction: SmcDirection;
  price: number;
  /** Timestamp (UTC ms) where the pattern/level originated (swing candle for swings & BOS) */
  formingTime: number;
  /** Timestamp (UTC ms) where the detection became confirmed (R-th candle for swings, breaking candle for BOS) */
  confirmedTime: number;
  status: DetectionStatus;
  params: Record<string, unknown>;
  /** Plain-English explanation shown in hover tooltip and detections table */
  why: string;
  /** Optional note (e.g., "CHoCH not implemented yet") */
  note?: string;
  sessionDate: string;
  swingKind?: SwingKind;
  brokenSwingId?: string;
  candleIndex: number;
  confirmCandleIndex: number;
}

export interface DetectionStatusChange {
  id: string;
  status: DetectionStatus;
  reason?: string;
  atTime: number;
}

export interface DetectorResult {
  detections: SmcDetection[];
  statusChanges: DetectionStatusChange[];
}

export interface SessionMarker {
  sessionDate: string;
  label: string;
  openUtc: number;
  candleIndex: number;
}

export interface DetectorUpdateContext {
  candle: Candle;
  candleIndex: number;
  sessionDate: string;
  sessionCandleIndex: number;
  isSessionStart: boolean;
  /** Outputs produced by upstream detectors on this same closed candle */
  upstreamDetections: ReadonlyMap<string, readonly SmcDetection[]>;
  /** Access latest known state of all detections if needed */
  allDetections: readonly SmcDetection[];
}

export interface SmcDetector<TParams extends Record<string, unknown> = Record<string, unknown>> {
  readonly id: string;
  readonly dependsOn: readonly string[];
  params: TParams;
  reset(carryOver?: boolean): void;
  update(ctx: DetectorUpdateContext): DetectorResult;
}

export interface SwingCandidateInput {
  sessionCandles: readonly Candle[];
  candidateSessionIdx: number;
  leftBars: number;
  rightBars: number;
  allowSessionStartEdge: boolean;
}

export interface SwingCandidateResult {
  isHigh: boolean;
  isLow: boolean;
}

/** Pluggable swing detection method interface. Only "fractal" is implemented right now. */
export interface SwingMethod {
  readonly id: 'fractal';
  readonly label: string;
  evaluate(input: SwingCandidateInput): SwingCandidateResult;
}

export interface SmcVisibilityOptions {
  swings: boolean;
  bos: boolean;
  initialAndOppositeBreaks: boolean;
  sessionLines: boolean;
  confirmationConnectors: boolean;
}

export interface SmcEngineConfig {
  timeframe: Timeframe;
  resetEachSession: boolean;
  swings: {
    method: 'fractal';
    leftBars: number;
    rightBars: number;
    allowSessionStartEdge: boolean;
    equalityTolerancePoints: number;
  };
  bos: {
    breakByWick: boolean;
    minBreakDistance: number;
  };
}

export const DEFAULT_SMC_CONFIG: Omit<SmcEngineConfig, 'timeframe'> = {
  resetEachSession: true,
  swings: {
    method: 'fractal',
    leftBars: 2,
    rightBars: 2,
    allowSessionStartEdge: true,
    equalityTolerancePoints: 0,
  },
  bos: {
    breakByWick: false,
    minBreakDistance: 0,
  },
};

export const DEFAULT_SMC_VISIBILITY: SmcVisibilityOptions = {
  swings: true,
  bos: true,
  initialAndOppositeBreaks: true,
  sessionLines: true,
  confirmationConnectors: true,
};

export interface SmcAnalysisResult {
  detections: SmcDetection[];
  sessionMarkers: SessionMarker[];
  bosState: BosTrendState;
  structureTrend: StructureTrend;
  skippedPartialSessionDate: string | null;
  analyzedCandleCount: number;
  elapsedMs: number;
}
