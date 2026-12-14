import type { Candle, ExchangeSegment, FormingCandle, Tick, Timeframe } from './types.ts';
import {
  alignToCandleStartUtc,
  formatISTDate,
  getSessionBoundsUtc,
  timeframeToMs,
} from './time.ts';

export type SupportedLiveTimeframe = '1m' | '5m';

interface SeriesState {
  token: string;
  exchange: ExchangeSegment;
  timeframe: SupportedLiveTimeframe;
  forming: FormingCandle | null;
  lastCumulativeVolume: number | null;
  lastSessionDate: string | null;
}

export interface CandleBuilderCallbacks {
  onCandleClose?: (candle: Candle) => void;
  onFormingUpdate?: (candle: FormingCandle) => void;
}

/**
 * Builds session-aligned live 1m and 5m candles from incoming ticks.
 * - Aligned strictly to NSE regular session 09:15 to 15:30 IST.
 * - Emits a closed Candle ONLY when a subsequent bucket tick arrives or flushSessionClose is called.
 * - Keeps the forming candle separate and marked `isComplete: false`.
 */
export class CandleBuilder {
  private readonly timeframes: SupportedLiveTimeframe[];
  private readonly states = new Map<string, SeriesState>();
  private readonly callbacks: CandleBuilderCallbacks;

  constructor(
    callbacks: CandleBuilderCallbacks = {},
    timeframes: SupportedLiveTimeframe[] = ['1m', '5m']
  ) {
    this.callbacks = callbacks;
    this.timeframes = timeframes;
  }

  private key(token: string, timeframe: SupportedLiveTimeframe): string {
    return `${token}::${timeframe}`;
  }

  private getOrCreateState(
    token: string,
    exchange: ExchangeSegment,
    timeframe: SupportedLiveTimeframe
  ): SeriesState {
    const k = this.key(token, timeframe);
    let state = this.states.get(k);
    if (!state) {
      state = {
        token,
        exchange,
        timeframe,
        forming: null,
        lastCumulativeVolume: null,
        lastSessionDate: null,
      };
      this.states.set(k, state);
    }
    return state;
  }

  /**
   * Process one tick across all tracked timeframes (1m and 5m).
   * Returns any candles that closed as a result of this tick.
   */
  processTick(tick: Tick): Candle[] {
    if (!Number.isFinite(tick.ltp) || tick.ltp <= 0) {
      return [];
    }

    const closedCandles: Candle[] = [];
    const tickDate = formatISTDate(tick.timestampUtc);
    const { openUtc, closeUtc } = getSessionBoundsUtc(tickDate);

    // TODO: Confirm with live Angel One WebSocket ticks whether post-close (15:30:00+) ticks
    // reflect closing auction adjustments. We close any forming candle at >= 15:30:00 IST
    // and ignore ticks outside the regular 09:15–15:30 IST session.
    if (tick.timestampUtc >= closeUtc) {
      for (const tf of this.timeframes) {
        const state = this.states.get(this.key(tick.token, tf));
        if (state?.forming && state.forming.timestampUtc < closeUtc) {
          const closed = this.closeForming(state);
          if (closed) closedCandles.push(closed);
        }
      }
      return closedCandles;
    }

    // Ignore pre-market ticks prior to 09:15 IST.
    if (tick.timestampUtc < openUtc) {
      return [];
    }

    for (const tf of this.timeframes) {
      const bucketStart = alignToCandleStartUtc(tick.timestampUtc, tf);
      if (bucketStart === null) continue;

      const state = this.getOrCreateState(tick.token, tick.exchange, tf);

      // Reset cumulative volume tracker when crossing into a new NSE trading day.
      if (state.lastSessionDate !== tickDate) {
        if (state.forming) {
          const prevClosed = this.closeForming(state);
          if (prevClosed) closedCandles.push(prevClosed);
        }
        state.lastSessionDate = tickDate;
        state.lastCumulativeVolume = null;
      }

      // Compute incremental volume delta from cumulative session volume when available.
      let deltaVolume = 0;
      if (typeof tick.volumeToday === 'number' && Number.isFinite(tick.volumeToday)) {
        if (state.lastCumulativeVolume !== null) {
          deltaVolume = Math.max(0, tick.volumeToday - state.lastCumulativeVolume);
        }
        state.lastCumulativeVolume = tick.volumeToday;
      }

      // Ignore out-of-order stale ticks belonging to an already-closed bucket.
      if (state.forming && bucketStart < state.forming.timestampUtc) {
        continue;
      }

      // New bucket arrived: close the previous forming candle (if any) without creating phantom flat bars.
      if (state.forming && bucketStart > state.forming.timestampUtc) {
        const closed = this.closeForming(state);
        if (closed) closedCandles.push(closed);
      }

      if (!state.forming) {
        state.forming = {
          token: tick.token,
          exchange: tick.exchange,
          timeframe: tf,
          timestampUtc: bucketStart,
          open: tick.ltp,
          high: tick.ltp,
          low: tick.ltp,
          close: tick.ltp,
          volume: deltaVolume,
          isComplete: false,
          tickCount: 1,
          lastTickUtc: tick.timestampUtc,
        };
      } else {
        state.forming.high = Math.max(state.forming.high, tick.ltp);
        state.forming.low = Math.min(state.forming.low, tick.ltp);
        state.forming.close = tick.ltp;
        state.forming.volume += deltaVolume;
        state.forming.tickCount += 1;
        state.forming.lastTickUtc = Math.max(state.forming.lastTickUtc, tick.timestampUtc);
      }

      if (this.callbacks.onFormingUpdate) {
        this.callbacks.onFormingUpdate({ ...state.forming });
      }
    }

    return closedCandles;
  }

  /**
   * Explicitly close any forming candles whose bucket end time <= nowUtc
   * (e.g., called on a 1s timer to emit the final 15:29/15:25 candle cleanly at 15:30:00 IST
   * or when a quiet bucket finishes).
   */
  flushExpired(nowUtc: number): Candle[] {
    const closedCandles: Candle[] = [];
    for (const state of this.states.values()) {
      if (!state.forming) continue;
      const bucketEnd = state.forming.timestampUtc + timeframeToMs(state.timeframe);
      const { closeUtc } = getSessionBoundsUtc(formatISTDate(state.forming.timestampUtc));
      const effectiveClose = Math.min(bucketEnd, closeUtc);
      if (nowUtc >= effectiveClose) {
        const closed = this.closeForming(state);
        if (closed) closedCandles.push(closed);
      }
    }
    return closedCandles;
  }

  private closeForming(state: SeriesState): Candle | null {
    if (!state.forming) return null;
    const f = state.forming;
    const closed: Candle = {
      token: f.token,
      exchange: f.exchange,
      timeframe: f.timeframe,
      timestampUtc: f.timestampUtc,
      open: f.open,
      high: f.high,
      low: f.low,
      close: f.close,
      volume: f.volume,
    };
    state.forming = null;
    if (this.callbacks.onCandleClose) {
      this.callbacks.onCandleClose(closed);
    }
    return closed;
  }

  getFormingCandle(token: string, timeframe: Timeframe): FormingCandle | null {
    if (timeframe !== '1m' && timeframe !== '5m') return null;
    const state = this.states.get(this.key(token, timeframe));
    return state?.forming ? { ...state.forming } : null;
  }

  getAllFormingCandles(): FormingCandle[] {
    const list: FormingCandle[] = [];
    for (const state of this.states.values()) {
      if (state.forming) {
        list.push({ ...state.forming });
      }
    }
    return list;
  }

  reset(token?: string): void {
    if (!token) {
      this.states.clear();
      return;
    }
    for (const tf of this.timeframes) {
      this.states.delete(this.key(token, tf));
    }
  }
}
