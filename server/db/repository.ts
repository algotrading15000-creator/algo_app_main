import type {
  Candle,
  ExchangeSegment,
  Instrument,
  InstrumentType,
  Timeframe,
} from '../../src/shared/types.ts';
import type { DrawingRecord } from '../../src/shared/drawingTypes.ts';

export interface InstrumentQueryOptions {
  query?: string;
  instrumentType?: InstrumentType;
  exchange?: ExchangeSegment;
  limit?: number;
}

/**
 * Repository interface decoupling market data storage from SQLite
 * so the database backend can be swapped later without touching services or routes.
 */
export interface MarketDataRepository {
  upsertInstruments(instruments: Instrument[]): number;
  searchInstruments(options: InstrumentQueryOptions): Instrument[];
  getInstrumentByToken(token: string, exchange?: ExchangeSegment): Instrument | null;
  getInstrumentCount(): number;

  upsertCandles(candles: Candle[]): number;
  getCandles(params: {
    token: string;
    exchange: ExchangeSegment;
    timeframe: Timeframe;
    fromUtc?: number;
    toUtc?: number;
  }): Candle[];
  getCandleBounds(
    token: string,
    exchange: ExchangeSegment,
    timeframe: Timeframe
  ): { minTs: number | null; maxTs: number | null; count: number };

  getDrawings(params: {
    token: string;
    exchange: ExchangeSegment;
    timeframe: Timeframe;
  }): DrawingRecord[];
  replaceDrawingsForSeries(
    token: string,
    exchange: ExchangeSegment,
    timeframe: Timeframe,
    drawings: DrawingRecord[]
  ): number;
  deleteDrawing(id: string): boolean;

  getMeta(key: string): string | null;
  setMeta(key: string, value: string): void;

  getStrategyPrefs(): StrategyPrefRecord[];
  upsertStrategyPref(pref: {
    id: string;
    enabled: boolean;
    showOverlays: boolean;
    updatedAtUtc: number;
  }): StrategyPrefRecord;

  close(): void;
}

export interface StrategyPrefRecord {
  id: string;
  enabled: boolean;
  showOverlays: boolean;
  updatedAtUtc: number;
}
