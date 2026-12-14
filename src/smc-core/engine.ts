import type { Candle } from '../shared/types.ts';
import type {
  DetectorResult,
  SessionMarker,
  SmcAnalysisResult,
  SmcDetection,
  SmcDetector,
  SmcEngineConfig,
  StructureTrend,
} from './types.ts';
import {
  filterStartingPartialSession,
  getSessionDateIST,
  getSessionLabelIST,
} from './session.ts';
import { SwingsDetector } from './detectors/swings/detector.ts';
import { BosDetector } from './detectors/bos/detector.ts';

/** Sort detectors topologically by their `dependsOn` declarations. */
export function sortDetectorsTopologically(detectors: readonly SmcDetector[]): SmcDetector[] {
  const byId = new Map<string, SmcDetector>();
  for (const d of detectors) byId.set(d.id, d);

  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: SmcDetector[] = [];

  const visit = (d: SmcDetector) => {
    if (visited.has(d.id)) return;
    if (visiting.has(d.id)) {
      throw new Error(`Circular SMC detector dependency detected involving "${d.id}".`);
    }
    visiting.add(d.id);
    for (const depId of d.dependsOn) {
      const dep = byId.get(depId);
      if (!dep) {
        throw new Error(`SMC detector "${d.id}" depends on unknown detector "${depId}".`);
      }
      visit(dep);
    }
    visiting.delete(d.id);
    visited.add(d.id);
    ordered.push(d);
  };

  for (const d of detectors) visit(d);
  return ordered;
}

export function computeStructureTrend(detections: readonly SmcDetection[]): StructureTrend {
  let latestHigh: SmcDetection | null = null;
  let latestLow: SmcDetection | null = null;

  for (let i = detections.length - 1; i >= 0; i -= 1) {
    const d = detections[i];
    if (d.detectorId !== 'swings') continue;
    if (!latestHigh && (d.type === 'HH' || d.type === 'LH' || d.type === 'EQH')) {
      latestHigh = d;
    }
    if (!latestLow && (d.type === 'HL' || d.type === 'LL' || d.type === 'EQL')) {
      latestLow = d;
    }
    if (latestHigh && latestLow) break;
  }

  if (latestHigh?.type === 'HH' && latestLow?.type === 'HL') return 'Bullish';
  if (latestHigh?.type === 'LH' && latestLow?.type === 'LL') return 'Bearish';
  return 'Mixed/Undefined';
}

export class SmcEngine {
  private readonly orderedDetectors: SmcDetector[];
  private readonly bosDetector: BosDetector | null;
  private detections: SmcDetection[] = [];
  private detectionById = new Map<string, SmcDetection>();
  private sessionMarkers: SessionMarker[] = [];
  private lastSessionDate: string | null = null;
  private sessionCandleIndex = 0;
  private globalCandleIndex = 0;

  constructor(detectors: readonly SmcDetector[]) {
    this.orderedDetectors = sortDetectorsTopologically(detectors);
    this.bosDetector =
      (this.orderedDetectors.find((d) => d instanceof BosDetector) as BosDetector | undefined) ??
      null;
  }

  reset(): void {
    for (const d of this.orderedDetectors) {
      d.reset(false);
    }
    this.detections = [];
    this.detectionById.clear();
    this.sessionMarkers = [];
    this.lastSessionDate = null;
    this.sessionCandleIndex = 0;
    this.globalCandleIndex = 0;
  }

  /** Process exactly one closed candle incrementally through all detectors in dependency order. */
  update(closedCandle: Candle): DetectorResult {
    const sessionDate = getSessionDateIST(closedCandle.timestampUtc);
    const isSessionStart = this.lastSessionDate === null || sessionDate !== this.lastSessionDate;

    if (isSessionStart) {
      this.lastSessionDate = sessionDate;
      this.sessionCandleIndex = 0;
      this.sessionMarkers.push({
        sessionDate,
        label: getSessionLabelIST(sessionDate),
        openUtc: closedCandle.timestampUtc,
        candleIndex: this.globalCandleIndex,
      });
    } else {
      this.sessionCandleIndex += 1;
    }

    const upstreamMap = new Map<string, SmcDetection[]>();
    const newDetections: SmcDetection[] = [];
    const newStatusChanges: DetectorResult['statusChanges'] = [];

    for (const detector of this.orderedDetectors) {
      const res = detector.update({
        candle: closedCandle,
        candleIndex: this.globalCandleIndex,
        sessionDate,
        sessionCandleIndex: this.sessionCandleIndex,
        isSessionStart,
        upstreamDetections: upstreamMap,
        allDetections: this.detections,
      });

      if (res.statusChanges.length > 0) {
        for (const ch of res.statusChanges) {
          const existing = this.detectionById.get(ch.id);
          if (existing) {
            existing.status = ch.status;
          }
          newStatusChanges.push(ch);
        }
      }

      if (res.detections.length > 0) {
        upstreamMap.set(detector.id, res.detections);
        for (const det of res.detections) {
          this.detections.push(det);
          this.detectionById.set(det.id, det);
          newDetections.push(det);
        }
      }
    }

    this.globalCandleIndex += 1;
    return { detections: newDetections, statusChanges: newStatusChanges };
  }

  getDetections(): readonly SmcDetection[] {
    return this.detections;
  }

  getSessionMarkers(): readonly SessionMarker[] {
    return this.sessionMarkers;
  }

  getBosState() {
    return this.bosDetector?.getState() ?? 'UNDEFINED';
  }

  getStructureTrend(): StructureTrend {
    return computeStructureTrend(this.detections);
  }
}

export function createDefaultSmcEngine(config: SmcEngineConfig): SmcEngine {
  const swings = new SwingsDetector({
    method: config.swings.method,
    leftBars: config.swings.leftBars,
    rightBars: config.swings.rightBars,
    allowSessionStartEdge: config.swings.allowSessionStartEdge,
    resetEachSession: config.resetEachSession,
    equalityTolerancePoints: config.swings.equalityTolerancePoints,
  });

  const bos = new BosDetector({
    breakByWick: config.bos.breakByWick,
    minBreakDistance: config.bos.minBreakDistance,
    resetEachSession: config.resetEachSession,
  });

  return new SmcEngine([swings, bos]);
}

/**
 * Analyze a full array of closed candles using the exact same incremental engine.
 * Automatically skips a partial first session on intraday timeframes.
 */
export function analyzeSmcCandles(
  candles: readonly Candle[],
  config: SmcEngineConfig
): SmcAnalysisResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const { candles: filtered, skippedPartialSessionDate } = filterStartingPartialSession(
    candles,
    config.timeframe
  );

  const engine = createDefaultSmcEngine(config);
  for (let i = 0; i < filtered.length; i += 1) {
    engine.update(filtered[i]);
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    detections: [...engine.getDetections()],
    sessionMarkers: [...engine.getSessionMarkers()],
    bosState: engine.getBosState(),
    structureTrend: engine.getStructureTrend(),
    skippedPartialSessionDate,
    analyzedCandleCount: filtered.length,
    elapsedMs: Math.max(0, t1 - t0),
  };
}
