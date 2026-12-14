import type {
  Candle,
  DataMode,
  ExchangeSegment,
  FeedStatus,
  Instrument,
  SubscriptionItem,
  Tick,
  Timeframe,
} from '../../src/shared/types.ts';

export interface ProviderProfile {
  clientCode: string;
  name: string;
  exchanges: string[];
}

export interface HistoricalFetchResult {
  candles: Candle[];
  chunksFetched: number;
}

export interface MarketDataProvider {
  readonly mode: DataMode;
  login(): Promise<void>;
  getProfile(): Promise<ProviderProfile>;
  loadInstruments(forceRefresh?: boolean): Promise<Instrument[]>;
  fetchHistoricalCandles(params: {
    token: string;
    exchange: ExchangeSegment;
    timeframe: Timeframe;
    fromUtc: number;
    toUtc: number;
    isIndex?: boolean;
  }): Promise<HistoricalFetchResult>;
  connectWebSocket(handlers: {
    onTick: (tick: Tick) => void;
    onStatusChange: (status: FeedStatus, error?: string | null) => void;
    onReconnect?: () => void;
  }): Promise<void>;
  subscribe(items: SubscriptionItem[]): void;
  unsubscribe(items: SubscriptionItem[]): void;
  disconnect(): void;
  getFeedStatus(): FeedStatus;
}
