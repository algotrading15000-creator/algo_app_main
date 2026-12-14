import type { Candle } from '../../../shared/types.ts';
import type {
  DetectorResult,
  DetectorUpdateContext,
  SmcDetection,
  SmcDetector,
  SmcDirection,
  SwingLabel,
} from '../../types.ts';
import { formatDateTimeIST } from '../../../shared/format.ts';
import { getSwingMethod } from './methods/fractal.ts';
import { DEFAULT_SWING_PARAMS, SwingParamsSchema, type SwingParams } from './schema.ts';

interface ConfirmedSwingRef {
  id: string;
  price: number;
  formingTime: number;
  confirmedTime: number;
  label: SwingLabel;
}

const SWING_DISPLAY_LABEL: Record<SwingLabel, string> = {
  HH: 'HH',
  HL: 'HL',
  LH: 'LH',
  LL: 'LL',
  EQH: 'EQH',
  EQL: 'EQL',
  FIRST_HIGH: 'first high',
  FIRST_LOW: 'first low',
};

function fmtPrice(v: number): string {
  return Number.isFinite(v) ? v.toFixed(2) : '—';
}

export class SwingsDetector implements SmcDetector<SwingParams> {
  readonly id = 'swings';
  readonly dependsOn: readonly string[] = [];
  params: SwingParams;

  private sessionCandles: Candle[] = [];
  private sessionGlobalIndices: number[] = [];
  private lastHigh: ConfirmedSwingRef | null = null;
  private lastLow: ConfirmedSwingRef | null = null;
  private seq = 0;

  constructor(params?: Partial<SwingParams>) {
    this.params = SwingParamsSchema.parse({ ...DEFAULT_SWING_PARAMS, ...params });
  }

  reset(carryOver = false): void {
    this.sessionCandles = [];
    this.sessionGlobalIndices = [];
    if (!carryOver) {
      this.lastHigh = null;
      this.lastLow = null;
      this.seq = 0;
    }
  }

  update(ctx: DetectorUpdateContext): DetectorResult {
    const detections: SmcDetection[] = [];

    if (ctx.isSessionStart && this.sessionCandles.length > 0) {
      // Clear current-session rolling candle buffer at session open.
      // When resetEachSession is false, preserve lastHigh / lastLow across sessions.
      this.sessionCandles = [];
      this.sessionGlobalIndices = [];
      if (this.params.resetEachSession) {
        this.lastHigh = null;
        this.lastLow = null;
      }
    }

    this.sessionCandles.push(ctx.candle);
    this.sessionGlobalIndices.push(ctx.candleIndex);

    const R = this.params.rightBars;
    const candidateSessionIdx = this.sessionCandles.length - 1 - R;
    if (candidateSessionIdx < 0) {
      return { detections, statusChanges: [] };
    }

    const method = getSwingMethod(this.params.method);
    const evaluated = method.evaluate({
      sessionCandles: this.sessionCandles,
      candidateSessionIdx,
      leftBars: this.params.leftBars,
      rightBars: R,
      allowSessionStartEdge: this.params.allowSessionStartEdge,
    });

    const candidateCandle = this.sessionCandles[candidateSessionIdx];
    const candidateGlobalIdx = this.sessionGlobalIndices[candidateSessionIdx];
    const leftUsed = Math.min(this.params.leftBars, candidateSessionIdx);
    const edgeNote =
      candidateSessionIdx < this.params.leftBars
        ? ` (session-start edge: used ${leftUsed} of ${this.params.leftBars} left candles)`
        : '';

    const tol = Math.max(0, this.params.equalityTolerancePoints);
    const paramsSnapshot = { ...this.params };

    if (evaluated.isHigh) {
      const price = candidateCandle.high;
      let type: SwingLabel;
      let direction: SmcDirection;
      let why: string;

      if (!this.lastHigh) {
        type = 'FIRST_HIGH';
        direction = 'neutral';
        why = `First confirmed fractal high of ${this.params.resetEachSession ? 'the session' : 'history'} at ${fmtPrice(price)}${edgeNote}. Confirmed after ${R} closed candle(s) at ${formatDateTimeIST(ctx.candle.timestampUtc)}.`;
      } else {
        const diff = price - this.lastHigh.price;
        if (Math.abs(diff) <= tol) {
          type = 'EQH';
          direction = 'neutral';
          why = `Equal high (EQH): ${fmtPrice(price)} is within ±${tol} pts of prior high ${fmtPrice(this.lastHigh.price)} (diff ${diff >= 0 ? '+' : ''}${diff.toFixed(2)})${edgeNote}.`;
        } else if (diff > 0) {
          type = 'HH';
          direction = 'bullish';
          why = `Higher high (HH): ${fmtPrice(price)} exceeds prior confirmed high ${fmtPrice(this.lastHigh.price)} by +${diff.toFixed(2)} pts${edgeNote}.`;
        } else {
          type = 'LH';
          direction = 'bearish';
          why = `Lower high (LH): ${fmtPrice(price)} is below prior confirmed high ${fmtPrice(this.lastHigh.price)} by ${diff.toFixed(2)} pts${edgeNote}.`;
        }
      }

      this.seq += 1;
      const id = `swing_h_${candidateCandle.timestampUtc}_${this.seq}`;
      const detection: SmcDetection = {
        id,
        detectorId: this.id,
        type,
        label: SWING_DISPLAY_LABEL[type],
        direction,
        price,
        formingTime: candidateCandle.timestampUtc,
        confirmedTime: ctx.candle.timestampUtc,
        status: 'active',
        params: paramsSnapshot,
        why,
        sessionDate: ctx.sessionDate,
        swingKind: 'high',
        candleIndex: candidateGlobalIdx,
        confirmCandleIndex: ctx.candleIndex,
      };
      this.lastHigh = {
        id,
        price,
        formingTime: candidateCandle.timestampUtc,
        confirmedTime: ctx.candle.timestampUtc,
        label: type,
      };
      detections.push(detection);
    }

    if (evaluated.isLow) {
      const price = candidateCandle.low;
      let type: SwingLabel;
      let direction: SmcDirection;
      let why: string;

      if (!this.lastLow) {
        type = 'FIRST_LOW';
        direction = 'neutral';
        why = `First confirmed fractal low of ${this.params.resetEachSession ? 'the session' : 'history'} at ${fmtPrice(price)}${edgeNote}. Confirmed after ${R} closed candle(s) at ${formatDateTimeIST(ctx.candle.timestampUtc)}.`;
      } else {
        const diff = price - this.lastLow.price;
        if (Math.abs(diff) <= tol) {
          type = 'EQL';
          direction = 'neutral';
          why = `Equal low (EQL): ${fmtPrice(price)} is within ±${tol} pts of prior low ${fmtPrice(this.lastLow.price)} (diff ${diff >= 0 ? '+' : ''}${diff.toFixed(2)})${edgeNote}.`;
        } else if (diff > 0) {
          type = 'HL';
          direction = 'bullish';
          why = `Higher low (HL): ${fmtPrice(price)} holds above prior confirmed low ${fmtPrice(this.lastLow.price)} by +${diff.toFixed(2)} pts${edgeNote}.`;
        } else {
          type = 'LL';
          direction = 'bearish';
          why = `Lower low (LL): ${fmtPrice(price)} drops below prior confirmed low ${fmtPrice(this.lastLow.price)} by ${diff.toFixed(2)} pts${edgeNote}.`;
        }
      }

      this.seq += 1;
      const id = `swing_l_${candidateCandle.timestampUtc}_${this.seq}`;
      const detection: SmcDetection = {
        id,
        detectorId: this.id,
        type,
        label: SWING_DISPLAY_LABEL[type],
        direction,
        price,
        formingTime: candidateCandle.timestampUtc,
        confirmedTime: ctx.candle.timestampUtc,
        status: 'active',
        params: paramsSnapshot,
        why,
        sessionDate: ctx.sessionDate,
        swingKind: 'low',
        candleIndex: candidateGlobalIdx,
        confirmCandleIndex: ctx.candleIndex,
      };
      this.lastLow = {
        id,
        price,
        formingTime: candidateCandle.timestampUtc,
        confirmedTime: ctx.candle.timestampUtc,
        label: type,
      };
      detections.push(detection);
    }

    return { detections, statusChanges: [] };
  }
}
