import type { DataSource, ExchangeSegment, InstrumentType } from './types.ts';

export type OrderSide = 'BUY' | 'SELL';
export type PositionSide = 'LONG' | 'SHORT';
export type OrderType = 'MARKET' | 'LIMIT' | 'STOP_LOSS';
export type OrderStatus = 'PENDING' | 'FILLED' | 'CANCELLED' | 'REJECTED';
export type TradeSegment = 'EQUITY_INTRADAY' | 'EQUITY_DELIVERY' | 'FUTURES' | 'OPTIONS';

export type ChargePresetId = 'ZERO' | 'FLAT_PER_ORDER' | 'PERCENT_WITH_CAP' | 'CUSTOM';

export interface SegmentChargeRates {
  brokerageFlatPerOrder: number;
  brokeragePct: number; // e.g. 0.03 means 0.03%
  brokerageCapPerOrder: number; // 0 means uncapped
  sttCttBuyPct: number;
  sttCttSellPct: number;
  exchangeTxPct: number;
  sebiTurnoverPct: number;
  stampDutyBuyPct: number;
  stampDutySellPct: number;
  gstPct: number; // applied to brokerage + exchangeTx + sebiTurnover
  otherChargesFlat: number;
  otherChargesPct: number;
}

export interface ChargeConfig {
  preset: ChargePresetId;
  verified: boolean;
  note: string;
  segments: Record<TradeSegment, SegmentChargeRates>;
}

export interface ChargeBreakdown {
  turnover: number;
  brokerage: number;
  sttCtt: number;
  exchangeTxCharge: number;
  sebiTurnoverFee: number;
  stampDuty: number;
  gst: number;
  otherCharges: number;
  total: number;
}

export interface RiskSettings {
  defaultStartingCapital: number;
  maxOpenPositions: number;
  maxDailyLoss: number;
  futuresMarginPct: number; // e.g. 15 means 15% of notional
  killSwitchActive: boolean;
}

export interface ExecutionSettings {
  slippagePoints: number;
  fillDelayMs: number;
  squareOffTimeIst: string; // HH:mm in IST, default "15:20"
}

export interface EmailSettings {
  enabled: boolean;
  recipients: string[];
  sendTimeIst: string; // HH:mm in IST, default "15:45"
  lastSendStatus: 'never' | 'sent' | 'failed';
  lastSendError: string | null;
  lastSentAtUtc: number | null;
  resendApiKeyConfigured: boolean;
  fromEmailConfigured: boolean;
}

export interface ChargeVersionRecord {
  version: number;
  effectiveFromUtc: number;
  changedBy: string;
  summary: string;
  config: ChargeConfig;
}

export interface ChargeChangeHistoryEntry {
  id: number;
  version: number;
  changedAtUtc: number;
  changedBy: string;
  segment: TradeSegment | 'GLOBAL';
  field: string;
  oldValue: string;
  newValue: string;
}

export interface CircuitBreakerSettings {
  enabled: boolean;
  maxConsecutiveLosses: number; // default 2
  maxDailyLossesEnabled: boolean; // default false
  maxDailyLosses: number; // default 4
  autoResetNextTradingDay: boolean; // default true
  overrideCooldownMinutes: number; // default 15 (0 allowed with warning)
  maxOverridesPerDay: number; // default 1
  postOverrideLossLimit: number; // default 1
}

export interface CircuitBreakerState {
  status: 'OPEN' | 'LOCKED';
  lockedAtUtc: number | null;
  lockReason: string | null;
  lockDateIst: string | null;
  currentLossStreak: number;
  postOverrideLossStreak: number;
  overrideActive: boolean;
  dailyLossCount: number;
  dailyLossAmount: number;
  overridesUsedToday: number;
  statsDateIst: string;
}

export interface OverrideRequest {
  acknowledged: boolean;
  phrase: string;
}

export interface StrategySignalRecord {
  id: string;
  token: string;
  exchange: ExchangeSegment;
  symbol: string;
  instrumentType: InstrumentType | 'OPTIONS';
  segment: TradeSegment;
  side: OrderSide;
  quantityLots: number;
  strategyName: string;
  reason: string;
  status: 'RECORDED_AUTO_OFF' | 'EXECUTED' | 'BLOCKED_LOCKED' | 'REJECTED';
  orderId: string | null;
  message: string;
  createdAtUtc: number;
}

export interface PaperSettingsBundle {
  charges: ChargeConfig;
  chargeVersion: number;
  chargeEffectiveFromUtc: number;
  risk: RiskSettings;
  execution: ExecutionSettings;
  email: EmailSettings;
  circuitBreaker: CircuitBreakerSettings;
  autoTradingEnabled: boolean;
}

export interface PaperAccount {
  id: string;
  name: string;
  startingCapital: number;
  status: 'active' | 'archived';
  createdAtUtc: number;
  archivedAtUtc: number | null;
}

export type LedgerEntryType =
  | 'CAPITAL'
  | 'TRADE_PNL'
  | 'BROKERAGE'
  | 'STT_CTT'
  | 'EXCHANGE_TX'
  | 'SEBI_FEE'
  | 'STAMP_DUTY'
  | 'GST'
  | 'OTHER_CHARGES';

export interface LedgerEntry {
  id: string;
  accountId: string;
  timestampUtc: number;
  entryType: LedgerEntryType;
  amount: number;
  balanceAfter: number;
  refId: string | null;
  description: string;
}

export interface OrderRecord {
  id: string;
  accountId: string;
  token: string;
  exchange: ExchangeSegment;
  symbol: string;
  instrumentType: InstrumentType | 'OPTIONS';
  segment: TradeSegment;
  side: OrderSide;
  orderType: OrderType;
  quantityLots: number;
  lotSize: number;
  quantityUnits: number;
  limitPrice: number | null;
  triggerPrice: number | null;
  stopLossPrice: number | null;
  targetPrice: number | null;
  status: OrderStatus;
  rejectReason: string | null;
  fillPrice: number | null;
  fillTimeUtc: number | null;
  slippageApplied: number;
  reduceOnly?: boolean;
  origin?: 'MANUAL' | 'AUTO';
  createdAtUtc: number;
  updatedAtUtc: number;
}

export interface PositionRecord {
  id: string;
  accountId: string;
  token: string;
  exchange: ExchangeSegment;
  symbol: string;
  instrumentType: InstrumentType | 'OPTIONS';
  segment: TradeSegment;
  side: PositionSide;
  quantityLots: number;
  lotSize: number;
  quantityUnits: number;
  avgEntryPrice: number;
  currentPrice: number | null;
  stopLossPrice: number | null;
  targetPrice: number | null;
  marginUsed: number;
  openCharges?: number;
  unrealizedPnl: number;
  realizedPnl: number;
  openedAtUtc: number;
  updatedAtUtc: number;
  isOpen: boolean;
}

export interface TradeRecord {
  id: string;
  accountId: string;
  orderId: string;
  positionId: string | null;
  token: string;
  exchange: ExchangeSegment;
  symbol: string;
  instrumentType: InstrumentType | 'OPTIONS';
  segment: TradeSegment;
  side: OrderSide;
  action: 'OPEN' | 'CLOSE';
  quantityLots: number;
  lotSize: number;
  quantityUnits: number;
  entryPrice: number;
  exitPrice: number | null;
  price: number;
  grossPnl: number;
  brokerage: number;
  sttCtt: number;
  exchangeTxCharge: number;
  sebiTurnoverFee: number;
  stampDuty: number;
  gst: number;
  otherCharges: number;
  totalCharges: number;
  netPnl: number;
  chargeVersion?: number;
  roundTripNetPnl?: number | null;
  executedAtUtc: number;
  dataSource: DataSource;
}

export type RiskEventType =
  | 'LOCK'
  | 'OVERRIDE'
  | 'AUTO_UNLOCK'
  | 'MAX_DAILY_LOSS'
  | 'KILL_SWITCH'
  | 'AUTO_SQUARE_OFF'
  | 'ORDER_REJECTED'
  | 'AUTO_SIGNAL_BLOCKED';

export interface RiskEventRecord {
  id: string;
  accountId: string;
  dateIst: string;
  eventType: RiskEventType;
  message: string;
  pnlAtEvent: number | null;
  streakCount: number | null;
  createdAtUtc: number;
}

export interface AccountSummary {
  account: PaperAccount;
  startingCapital: number;
  cash: number;
  equity: number;
  marginUsed: number;
  availableFunds: number;
  realizedPnl: number;
  unrealizedPnl: number;
  todayPnl: number;
  totalPnl: number;
  chargesPaid: number;
  ledgerBalanced: boolean;
  openPositionCount: number;
  pendingOrderCount: number;
  dailyLossBreached: boolean;
  killSwitchActive: boolean;
  autoTradingEnabled: boolean;
  circuitBreaker: CircuitBreakerState;
  circuitBreakerSettings: CircuitBreakerSettings;
}

export interface PlaceOrderRequest {
  token: string;
  exchange: ExchangeSegment;
  symbol: string;
  instrumentType: InstrumentType | 'OPTIONS';
  segment?: TradeSegment;
  side: OrderSide;
  orderType: OrderType;
  quantityLots: number;
  lotSize?: number;
  tickSize?: number;
  limitPrice?: number | null;
  triggerPrice?: number | null;
  stopLossPrice?: number | null;
  targetPrice?: number | null;
  referencePrice?: number | null;
  reduceOnly?: boolean;
  origin?: 'MANUAL' | 'AUTO';
}

export interface EquitySnapshot {
  id: number;
  accountId: string;
  dateIst: string;
  timestampUtc: number;
  equity: number;
  cash: number;
  unrealizedPnl: number;
}

export interface ReportLogEntry {
  dateIst: string;
  fileName: string;
  filePath: string;
  generatedAtUtc: number;
  sentAtUtc: number | null;
  sendStatus: 'generated' | 'sent' | 'failed';
  sendError: string | null;
  recipients: string[];
  mode: 'scheduled' | 'manual';
  fileExists?: boolean;
}

export interface ReportsStatusResponse {
  reports: ReportLogEntry[];
  missedReportToday: boolean;
  todayDateIst: string;
  scheduledSendTimeIst: string;
  emailEnabled: boolean;
  resendConfigured: boolean;
}
