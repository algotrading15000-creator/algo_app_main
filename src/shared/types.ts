export type NativeTimeframe = '1m' | '3m' | '5m' | '10m' | '15m' | '30m' | '1h' | '1d';

export type Timeframe =
  | '1m'
  | '2m'
  | '3m'
  | '5m'
  | '10m'
  | '15m'
  | '30m'
  | '45m'
  | '1h'
  | '2h'
  | '3h'
  | '4h'
  | '1d'
  | '2d'
  | '3d'
  | '5d'
  | '10d'
  | '15d'
  | '30d';

export const NATIVE_TIMEFRAMES: readonly NativeTimeframe[] = [
  '1m',
  '3m',
  '5m',
  '10m',
  '15m',
  '30m',
  '1h',
  '1d',
];

export const ALL_TIMEFRAMES: readonly Timeframe[] = [
  '1m',
  '2m',
  '3m',
  '5m',
  '10m',
  '15m',
  '30m',
  '45m',
  '1h',
  '2h',
  '3h',
  '4h',
  '1d',
  '2d',
  '3d',
  '5d',
  '10d',
  '15d',
  '30d',
];

export const QUICK_TIMEFRAMES: readonly Timeframe[] = ['1m', '5m', '15m', '30m'];

export interface StrategyRegistryItem {
  id: string;
  name: string;
  folder: string;
  enabled: boolean;
  showOverlays: boolean;
  updatedAtUtc: number | null;
}

export type ExchangeSegment = 'NSE' | 'NFO';

export type InstrumentType = 'INDEX' | 'EQUITY' | 'FUTURES';

export type DataSource = 'ANGEL';

export type DataMode = 'LIVE';

export type LiveBadgeStatus = 'LIVE' | 'MARKET CLOSED' | 'NO FEED';

export interface Instrument {
  token: string;
  symbol: string;
  name: string;
  exchange: ExchangeSegment;
  instrumentType: InstrumentType;
  lotSize: number;
  tickSize: number;
  expiry: string | null;
  strike: number | null;
  updatedAtUtc: number;
}

export interface Candle {
  token: string;
  exchange: ExchangeSegment;
  timeframe: Timeframe;
  /** Candle start timestamp in UTC epoch milliseconds */
  timestampUtc: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface FormingCandle extends Candle {
  isComplete: false;
  tickCount: number;
  lastTickUtc: number;
}

export interface Tick {
  token: string;
  exchange: ExchangeSegment;
  ltp: number;
  /** Cumulative session volume when available (indices report 0/undefined) */
  volumeToday?: number;
  /** Exchange or feed timestamp in UTC epoch milliseconds */
  timestampUtc: number;
  sequenceNumber?: number;
  mode: DataMode;
}

export type QualityIssueSeverity = 'error' | 'warning' | 'info';

export type QualityIssueType =
  | 'DUPLICATE'
  | 'OUT_OF_ORDER'
  | 'MISSING_CANDLE'
  | 'NON_POSITIVE_PRICE'
  | 'HIGH_BELOW_LOW'
  | 'INVALID_OHLC_RANGE'
  | 'LARGE_GAP'
  | 'OUTSIDE_SESSION';

export interface QualityIssue {
  id: string;
  type: QualityIssueType;
  severity: QualityIssueSeverity;
  timestampUtc: number;
  timestampIst: string;
  message: string;
  details?: string;
}

export interface QualityReport {
  token: string;
  exchange: ExchangeSegment;
  timeframe: Timeframe;
  fromUtc: number | null;
  toUtc: number | null;
  checkedAtUtc: number;
  totalStored: number;
  expectedInSession: number;
  completenessPct: number;
  summary: {
    duplicates: number;
    outOfOrder: number;
    missingCandles: number;
    nonPositivePrices: number;
    highBelowLow: number;
    invalidOhlcRange: number;
    largeGaps: number;
    outsideSession: number;
  };
  issues: QualityIssue[];
  truncated: boolean;
}

export type CheckStepStatus = 'pending' | 'running' | 'pass' | 'fail' | 'skipped';

export interface ConnectionCheckStep {
  id:
    | 'env_vars'
    | 'login'
    | 'profile'
    | 'instrument_master'
    | 'historical_fetch'
    | 'websocket_connect'
    | 'first_tick';
  label: string;
  description: string;
  status: CheckStepStatus;
  durationMs: number | null;
  message: string;
  error: string | null;
}

export interface ConnectionCheckReport {
  runAtUtc: number;
  mode: DataMode;
  overallPassed: boolean;
  steps: ConnectionCheckStep[];
}

export type LogLevel = 'info' | 'warn' | 'error' | 'debug';

export interface LogEntry {
  id: number;
  timestampUtc: number;
  level: LogLevel;
  source: string;
  message: string;
  meta?: Record<string, string | number | boolean | null>;
}

export interface SubscriptionItem {
  token: string;
  exchange: ExchangeSegment;
  symbol?: string;
}

export interface HolidayEntry {
  date: string; // YYYY-MM-DD in IST
  description: string;
}

export interface HolidayCalendar {
  exchange: string;
  note?: string;
  holidays: HolidayEntry[];
}

export type FeedStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export type LoginStatus = 'logged_out' | 'authenticated' | 'error';

export interface HealthStatus {
  dataSource: DataSource;
  dataSourceError: string | null;
  badgeStatus: LiveBadgeStatus;
  dataMode: DataMode;
  loginStatus: LoginStatus;
  feedStatus: FeedStatus;
  lastError: string | null;
  lastTickUtc: number | null;
  secondsSinceLastTick: number | null;
  marketOpen: boolean;
  staleTickWarning: boolean;
  reconnectCount: number;
  subscriptions: SubscriptionItem[];
  instrumentCount: number;
  lastInstrumentRefreshUtc: number | null;
  envConfigured: boolean;
  envStatus: { name: string; present: boolean }[];
  serverTimeUtc: number;
  profileName: string | null;
}

export interface CandleQueryResponse {
  token: string;
  exchange: ExchangeSegment;
  timeframe: Timeframe;
  mode: DataMode;
  isIndex: boolean;
  fromUtc: number;
  toUtc: number;
  fetchedFromProvider: boolean;
  chunksFetched: number;
  candles: Candle[];
  formingCandle: FormingCandle | null;
  derivedFrom?: NativeTimeframe;
  lastBarIncomplete?: boolean;
}

export type WsServerMessage =
  | {
      type: 'snapshot';
      health: HealthStatus;
      ticks: Tick[];
      formingCandles: FormingCandle[];
      logs: LogEntry[];
    }
  | { type: 'tick'; tick: Tick }
  | { type: 'forming_candle'; candle: FormingCandle }
  | { type: 'candle_closed'; candle: Candle }
  | { type: 'health'; health: HealthStatus }
  | { type: 'log'; entry: LogEntry };
