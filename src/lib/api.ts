import type {
  CandleQueryResponse,
  ConnectionCheckReport,
  DataMode,
  ExchangeSegment,
  HealthStatus,
  HolidayCalendar,
  Instrument,
  InstrumentType,
  LogEntry,
  LogLevel,
  QualityReport,
  StrategyRegistryItem,
  SubscriptionItem,
  Timeframe,
} from '../shared/types.ts';
import type { DrawingRecord } from '../shared/drawingTypes.ts';
import type {
  AccountSummary,
  ChargeChangeHistoryEntry,
  ChargeConfig,
  ChargeVersionRecord,
  CircuitBreakerSettings,
  CircuitBreakerState,
  EmailSettings,
  ExecutionSettings,
  LedgerEntry,
  OrderRecord,
  OverrideRequest,
  PaperAccount,
  PaperSettingsBundle,
  PlaceOrderRequest,
  PositionRecord,
  ReportLogEntry,
  ReportsStatusResponse,
  RiskEventRecord,
  RiskSettings,
  StrategySignalRecord,
  TradeRecord,
} from '../shared/paperTypes.ts';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      (payload && typeof payload.error === 'string' && payload.error) ||
      `Request failed (HTTP ${res.status})`;
    throw new Error(message);
  }
  return payload as T;
}

export const api = {
  getHealth: () => requestJson<HealthStatus>('/api/health'),

  getLogs: (params?: { level?: LogLevel; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.level) qs.set('level', params.level);
    if (params?.limit) qs.set('limit', String(params.limit));
    return requestJson<{ entries: LogEntry[] }>(`/api/logs?${qs.toString()}`);
  },

  getHolidays: () => requestJson<HolidayCalendar>('/api/holidays'),

  saveHolidays: (calendar: HolidayCalendar) =>
    requestJson<HolidayCalendar>('/api/holidays', {
      method: 'PUT',
      body: JSON.stringify(calendar),
    }),

  searchInstruments: (params: {
    q?: string;
    type?: InstrumentType | '';
    exchange?: ExchangeSegment | '';
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.type) qs.set('type', params.type);
    if (params.exchange) qs.set('exchange', params.exchange);
    if (params.limit) qs.set('limit', String(params.limit));
    return requestJson<{
      items: Instrument[];
      totalCount: number;
      lastRefreshUtc: number | null;
      mode: DataMode;
    }>(`/api/instruments?${qs.toString()}`);
  },

  refreshInstruments: () =>
    requestJson<{ count: number; mode: DataMode; lastRefreshUtc: number }>(
      '/api/instruments/refresh',
      { method: 'POST' }
    ),

  getCandles: (params: {
    token: string;
    exchange: ExchangeSegment;
    timeframe: Timeframe;
    fromUtc: number;
    toUtc: number;
    refresh?: boolean;
  }) => {
    const qs = new URLSearchParams({
      token: params.token,
      exchange: params.exchange,
      timeframe: params.timeframe,
      from: String(params.fromUtc),
      to: String(params.toUtc),
    });
    if (params.refresh) qs.set('refresh', 'true');
    return requestJson<CandleQueryResponse>(`/api/candles?${qs.toString()}`);
  },

  runDataQuality: (body: {
    token: string;
    exchange: ExchangeSegment;
    timeframe: Timeframe;
    fromUtc?: number;
    toUtc?: number;
  }) =>
    requestJson<QualityReport>('/api/data-quality', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getLastConnectionTest: () =>
    requestJson<{ report: ConnectionCheckReport | null }>('/api/connection-test/last'),

  runConnectionTest: () =>
    requestJson<{ report: ConnectionCheckReport }>('/api/connection-test/run', {
      method: 'POST',
    }),

  subscribeFeed: (items: SubscriptionItem[]) =>
    requestJson<{ subscriptions: SubscriptionItem[] }>('/api/feed/subscribe', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),

  startFeed: () => requestJson<HealthStatus>('/api/feed/start', { method: 'POST' }),

  stopFeed: () => requestJson<HealthStatus>('/api/feed/stop', { method: 'POST' }),

  switchMode: (mode: DataMode) =>
    requestJson<HealthStatus>('/api/provider/mode', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }),

  getDrawings: (params: {
    token: string;
    exchange: ExchangeSegment;
    timeframe: Timeframe;
  }) => {
    const qs = new URLSearchParams({
      token: params.token,
      exchange: params.exchange,
      timeframe: params.timeframe,
    });
    return requestJson<{ drawings: DrawingRecord[] }>(`/api/drawings?${qs.toString()}`);
  },

  saveDrawings: (body: {
    token: string;
    exchange: ExchangeSegment;
    timeframe: Timeframe;
    drawings: DrawingRecord[];
  }) =>
    requestJson<{ savedCount: number }>('/api/drawings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  deleteDrawing: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/drawings/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getStrategies: () =>
    requestJson<{ strategies: StrategyRegistryItem[]; templateReadmePath: string }>(
      '/api/strategies'
    ),

  updateStrategyPref: (
    id: string,
    patch: { enabled?: boolean; showOverlays?: boolean }
  ) =>
    requestJson<{ strategy: StrategyRegistryItem }>(
      `/api/strategies/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(patch),
      }
    ),

  getStrategyTemplateReadme: () =>
    requestJson<{ path: string; content: string }>('/api/strategies/template-readme'),

  // Paper Trading
  getPaperSummary: () => requestJson<AccountSummary>('/api/paper/summary'),

  getPaperOrders: () => requestJson<{ orders: OrderRecord[] }>('/api/paper/orders'),

  placePaperOrder: (body: PlaceOrderRequest) =>
    requestJson<{ order: OrderRecord }>('/api/paper/orders', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  cancelPaperOrder: (id: string) =>
    requestJson<{ order: OrderRecord }>(`/api/paper/orders/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getPaperPositions: () => requestJson<{ positions: PositionRecord[] }>('/api/paper/positions'),

  closePaperPosition: (id: string) =>
    requestJson<{ order: OrderRecord }>(`/api/paper/positions/${encodeURIComponent(id)}/close`, {
      method: 'POST',
    }),

  getPaperTrades: () => requestJson<{ trades: TradeRecord[] }>('/api/paper/trades'),

  getPaperLedger: () => requestJson<{ entries: LedgerEntry[] }>('/api/paper/ledger'),

  getPaperRiskEvents: (date?: string) => {
    const qs = date ? `?date=${encodeURIComponent(date)}` : '';
    return requestJson<{ events: RiskEventRecord[]; dateIst: string }>(
      `/api/paper/risk-events${qs}`
    );
  },

  resetPaperAccount: (startingCapital: number) =>
    requestJson<{ archivedAccountId: string; newAccount: PaperAccount; summary: AccountSummary }>(
      '/api/paper/reset',
      {
        method: 'POST',
        body: JSON.stringify({ startingCapital }),
      }
    ),

  activateKillSwitch: () =>
    requestJson<{ cancelledOrders: number; closedPositions: number; summary: AccountSummary }>(
      '/api/paper/kill-switch',
      { method: 'POST' }
    ),

  resetKillSwitch: () =>
    requestJson<{ summary: AccountSummary }>('/api/paper/kill-switch/reset', {
      method: 'POST',
    }),

  getPaperSettings: () => requestJson<PaperSettingsBundle>('/api/paper/settings'),

  getAllPaperRiskEvents: () =>
    requestJson<{ events: RiskEventRecord[]; dateIst: string }>('/api/paper/risk-events?all=1'),

  getChargeHistory: () =>
    requestJson<{ versions: ChargeVersionRecord[]; history: ChargeChangeHistoryEntry[] }>(
      '/api/paper/charges/history'
    ),

  saveChargeConfig: (charges: ChargeConfig, changedBy = 'User') =>
    requestJson<{
      charges: ChargeConfig;
      chargeVersion: number;
      chargeEffectiveFromUtc: number;
      versions: ChargeVersionRecord[];
      history: ChargeChangeHistoryEntry[];
    }>('/api/paper/settings/charges', {
      method: 'PUT',
      body: JSON.stringify({ charges, changedBy }),
    }),

  saveCircuitBreakerSettings: (settings: CircuitBreakerSettings) =>
    requestJson<{ circuitBreaker: CircuitBreakerSettings }>(
      '/api/paper/settings/circuit-breaker',
      {
        method: 'PUT',
        body: JSON.stringify(settings),
      }
    ),

  getCircuitBreakerStatus: () =>
    requestJson<{ state: CircuitBreakerState; settings: CircuitBreakerSettings }>(
      '/api/paper/circuit-breaker'
    ),

  overrideCircuitBreaker: (payload: OverrideRequest) =>
    requestJson<{ state: CircuitBreakerState; summary: AccountSummary }>(
      '/api/paper/circuit-breaker/override',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  getAutoTrading: () => requestJson<{ enabled: boolean }>('/api/paper/auto-trading'),

  setAutoTrading: (enabled: boolean) =>
    requestJson<{ enabled: boolean; summary: AccountSummary }>('/api/paper/auto-trading', {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    }),

  getStrategySignals: () =>
    requestJson<{ signals: StrategySignalRecord[] }>('/api/paper/signals'),

  saveRiskSettings: (risk: RiskSettings) =>
    requestJson<{ risk: RiskSettings }>('/api/paper/settings/risk', {
      method: 'PUT',
      body: JSON.stringify(risk),
    }),

  saveExecutionSettings: (execution: ExecutionSettings) =>
    requestJson<{ execution: ExecutionSettings }>('/api/paper/settings/execution', {
      method: 'PUT',
      body: JSON.stringify(execution),
    }),

  saveEmailSettings: (email: { enabled: boolean; recipients: string[]; sendTimeIst: string }) =>
    requestJson<{ email: EmailSettings }>('/api/paper/settings/email', {
      method: 'PUT',
      body: JSON.stringify(email),
    }),

  // Reports & Email
  getReportsStatus: () => requestJson<ReportsStatusResponse>('/api/reports'),

  generateReport: (dateIst?: string) =>
    requestJson<{ report: ReportLogEntry }>('/api/reports/generate', {
      method: 'POST',
      body: JSON.stringify(dateIst ? { dateIst } : {}),
    }),

  regenerateReport: (dateIst: string) =>
    requestJson<{ report: ReportLogEntry }>(
      `/api/reports/${encodeURIComponent(dateIst)}/regenerate`,
      { method: 'POST' }
    ),

  resendReport: (dateIst: string) =>
    requestJson<{ entry: ReportLogEntry; skipped: boolean; reason?: string }>(
      `/api/reports/${encodeURIComponent(dateIst)}/resend`,
      { method: 'POST' }
    ),

  sendTestEmail: (recipients?: string[]) =>
    requestJson<{ ok: true; id: string }>('/api/reports/test-email', {
      method: 'POST',
      body: JSON.stringify(recipients ? { recipients } : {}),
    }),
};
