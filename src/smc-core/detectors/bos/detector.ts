import type {
  BosEventType,
  BosTrendState,
  DetectionStatusChange,
  DetectorResult,
  DetectorUpdateContext,
  SmcDetection,
  SmcDetector,
} from '../../types.ts';
import { DEFAULT_BOS_PARAMS, BosParamsSchema, type BosParams } from './schema.ts';

interface TrackedSwing {
  id: string;
  price: number;
  formingTime: number;
  confirmedTime: number;
  candleIndex: number;
  swingKind: 'high' | 'low';
  label: string;
}

function fmtPrice(v: number): string {
  return Number.isFinite(v) ? v.toFixed(2) : '—';
}

export class BosDetector implements SmcDetector<BosParams> {
  readonly id = 'bos';
  readonly dependsOn: readonly string[] = ['swings'];
  params: BosParams;

  private state: BosTrendState = 'UNDEFINED';
  private activeHigh: TrackedSwing | null = null;
  private activeLow: TrackedSwing | null = null;
  private brokenIds = new Set<string>();
  private hasSeenCandle = false;
  private seq = 0;

  constructor(params?: Partial<BosParams>) {
    this.params = BosParamsSchema.parse({ ...DEFAULT_BOS_PARAMS, ...params });
  }

  getState(): BosTrendState {
    return this.state;
  }

  reset(carryOver = false): void {
    this.hasSeenCandle = false;
    if (!carryOver) {
      this.state = 'UNDEFINED';
      this.activeHigh = null;
      this.activeLow = null;
      this.brokenIds.clear();
      this.seq = 0;
    }
  }

  update(ctx: DetectorUpdateContext): DetectorResult {
    const detections: SmcDetection[] = [];
    const statusChanges: DetectionStatusChange[] = [];

    if (ctx.isSessionStart && this.hasSeenCandle && this.params.resetEachSession) {
      this.state = 'UNDEFINED';
      this.activeHigh = null;
      this.activeLow = null;
    }
    this.hasSeenCandle = true;

    const candle = ctx.candle;
    const minDist = Math.max(0, this.params.minBreakDistance);
    const highProbe = this.params.breakByWick ? candle.high : candle.close;
    const lowProbe = this.params.breakByWick ? candle.low : candle.close;
    const probeWord = this.params.breakByWick ? 'wick' : 'close';
    const paramsSnapshot = { ...this.params };

    // 1. Check breaks against existing confirmed unbroken swings (BEFORE registering swings confirmed on this candle
    //    so a newly confirmed swing cannot be broken on the exact candle that confirmed it).
    const highCandidate =
      this.activeHigh && !this.brokenIds.has(this.activeHigh.id) ? this.activeHigh : null;
    const lowCandidate =
      this.activeLow && !this.brokenIds.has(this.activeLow.id) ? this.activeLow : null;

    const brokeHigh =
      highCandidate !== null && highProbe > highCandidate.price + minDist;
    const brokeLow =
      lowCandidate !== null && lowProbe < lowCandidate.price - minDist;

    let chosen: 'high' | 'low' | null = null;
    if (brokeHigh && brokeLow) {
      // Deterministic tie-breaker when one wide candle breaks both levels
      chosen = candle.close >= candle.open ? 'high' : 'low';
    } else if (brokeHigh) {
      chosen = 'high';
    } else if (brokeLow) {
      chosen = 'low';
    }

    if (chosen === 'high' && highCandidate) {
      const prevState = this.state;
      let type: BosEventType;
      let label: string;
      let note: string | undefined;
      let why: string;
      const dist = highProbe - highCandidate.price;

      if (prevState === 'UNDEFINED') {
        type = 'INITIAL_BREAK';
        label = 'break';
        this.state = 'BULLISH';
        why = `Initial break above ${highCandidate.label} (${fmtPrice(highCandidate.price)}) by ${probeWord} at ${fmtPrice(highProbe)} (+${dist.toFixed(2)} pts). Sets structure state to BULLISH.`;
      } else if (prevState === 'BULLISH') {
        type = 'BOS';
        label = 'BOS';
        why = `Bullish BOS: candle ${probeWord} (${fmtPrice(highProbe)}) broke above confirmed ${highCandidate.label} (${fmtPrice(highCandidate.price)}) by +${dist.toFixed(2)} pts.`;
      } else {
        type = 'OPPOSITE_BREAK';
        label = 'opp. break';
        note = 'CHoCH not implemented yet';
        this.state = 'BULLISH';
        why = `Opposite break (bullish) above ${highCandidate.label} (${fmtPrice(highCandidate.price)}) by ${probeWord} at ${fmtPrice(highProbe)} (+${dist.toFixed(2)} pts) while bearish. Flips state to BULLISH. ${note}.`;
      }

      this.brokenIds.add(highCandidate.id);
      this.activeHigh = null;
      statusChanges.push({
        id: highCandidate.id,
        status: 'broken',
        reason: `Broken by ${type} at ${fmtPrice(highProbe)}`,
        atTime: candle.timestampUtc,
      });

      this.seq += 1;
      detections.push({
        id: `bos_up_${candle.timestampUtc}_${this.seq}`,
        detectorId: this.id,
        type,
        label,
        direction: 'bullish',
        price: highCandidate.price,
        formingTime: highCandidate.formingTime,
        confirmedTime: candle.timestampUtc,
        status: 'active',
        params: paramsSnapshot,
        why,
        note,
        sessionDate: ctx.sessionDate,
        brokenSwingId: highCandidate.id,
        candleIndex: highCandidate.candleIndex,
        confirmCandleIndex: ctx.candleIndex,
      });
    } else if (chosen === 'low' && lowCandidate) {
      const prevState = this.state;
      let type: BosEventType;
      let label: string;
      let note: string | undefined;
      let why: string;
      const dist = lowCandidate.price - lowProbe;

      if (prevState === 'UNDEFINED') {
        type = 'INITIAL_BREAK';
        label = 'break';
        this.state = 'BEARISH';
        why = `Initial break below ${lowCandidate.label} (${fmtPrice(lowCandidate.price)}) by ${probeWord} at ${fmtPrice(lowProbe)} (-${dist.toFixed(2)} pts). Sets structure state to BEARISH.`;
      } else if (prevState === 'BEARISH') {
        type = 'BOS';
        label = 'BOS';
        why = `Bearish BOS: candle ${probeWord} (${fmtPrice(lowProbe)}) broke below confirmed ${lowCandidate.label} (${fmtPrice(lowCandidate.price)}) by -${dist.toFixed(2)} pts.`;
      } else {
        type = 'OPPOSITE_BREAK';
        label = 'opp. break';
        note = 'CHoCH not implemented yet';
        this.state = 'BEARISH';
        why = `Opposite break (bearish) below ${lowCandidate.label} (${fmtPrice(lowCandidate.price)}) by ${probeWord} at ${fmtPrice(lowProbe)} (-${dist.toFixed(2)} pts) while bullish. Flips state to BEARISH. ${note}.`;
      }

      this.brokenIds.add(lowCandidate.id);
      this.activeLow = null;
      statusChanges.push({
        id: lowCandidate.id,
        status: 'broken',
        reason: `Broken by ${type} at ${fmtPrice(lowProbe)}`,
        atTime: candle.timestampUtc,
      });

      this.seq += 1;
      detections.push({
        id: `bos_dn_${candle.timestampUtc}_${this.seq}`,
        detectorId: this.id,
        type,
        label,
        direction: 'bearish',
        price: lowCandidate.price,
        formingTime: lowCandidate.formingTime,
        confirmedTime: candle.timestampUtc,
        status: 'active',
        params: paramsSnapshot,
        why,
        note,
        sessionDate: ctx.sessionDate,
        brokenSwingId: lowCandidate.id,
        candleIndex: lowCandidate.candleIndex,
        confirmCandleIndex: ctx.candleIndex,
      });
    }

    // 2. Register newly confirmed swings emitted on this closed candle as future break targets.
    const swingEvents = ctx.upstreamDetections.get('swings') ?? [];
    for (const s of swingEvents) {
      if (this.brokenIds.has(s.id)) continue;
      if (s.swingKind === 'high') {
        this.activeHigh = {
          id: s.id,
          price: s.price,
          formingTime: s.formingTime,
          confirmedTime: s.confirmedTime,
          candleIndex: s.candleIndex,
          swingKind: 'high',
          label: s.label,
        };
      } else if (s.swingKind === 'low') {
        this.activeLow = {
          id: s.id,
          price: s.price,
          formingTime: s.formingTime,
          confirmedTime: s.confirmedTime,
          candleIndex: s.candleIndex,
          swingKind: 'low',
          label: s.label,
        };
      }
    }

    return { detections, statusChanges };
  }
}
