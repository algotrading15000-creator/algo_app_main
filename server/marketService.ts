import { EventEmitter } from 'events';
import type {
  Candle,
  CandleQueryResponse,
  ConnectionCheckReport,
  ConnectionCheckStep,
  DataMode,
  DataSource,
  ExchangeSegment,
  FeedStatus,
  FormingCandle,
  HealthStatus,
  Instrument,
  InstrumentType,
  LoginStatus,
  QualityReport,
  StrategyRegistryItem,
  SubscriptionItem,
  Tick,
  Timeframe,
} from '../src/shared/types.ts';
import type { DrawingRecord } from '../src/shared/drawingTypes.ts';
import { CandleBuilder } from '../src/shared/candleBuilder.ts';
import { analyzeCandles } from '../src/shared/dataQuality.ts';
import {
  aggregateCandles,
  getBaseTimeframe,
  isNativeTimeframe,
  type AggregationResult,
} from '../src/shared/aggregation.ts';
import { computeBadgeStatus, LIVE_TICK_MAX_AGE_MS } from '../src/shared/feedBadge.ts';
import { isMarketOpenIST, MS_PER_DAY } from '../src/shared/time.ts';
import { formatNumberIN } from '../src/shared/format.ts';
import {
  areAngelEnvVarsPresent,
  getAppPaths,
  getConfiguredDataSource,
  getEnvStatus,
  getHolidayDateSet,
} from './config.ts';
import { logger } from './logger.ts';
import { discoverStrategies } from './strategyRegistry.ts';
import type { MarketDataRepository } from './db/repository.ts';
import { SqliteMarketDataRepository } from './db/sqliteRepository.ts';
import type { MarketDataProvider } from './providers/types.ts';
import { AngelSmartApiClient } from './providers/angelSmartApiClient.ts';

const NIFTY_50_TOKEN = '99926000';
const META_INSTRUMENTS_REFRESH = 'instruments_last_refresh_utc';

export interface MarketServiceOptions {
  dataSource?: DataSource;
  dataSourceError?: string | null;
  angelProvider?: MarketDataProvider;
  now?: () => number;
}

export class MarketService extends EventEmitter {
  private readonly repo: MarketDataRepository;
  private readonly dataSource: DataSource = 'ANGEL';
  private readonly dataSourceError: string | null;
  private readonly activeProvider: MarketDataProvider;
  private readonly candleBuilder: CandleBuilder;
  private readonly nowFn: () => number;

  private loginStatus: LoginStatus;
  private profileName: string | null = null;
  private feedStatus: FeedStatus = 'disconnected';
  private lastError: string | null = null;
  private lastTickUtc: number | null = null;
  private reconnectCount = 0;
  private subscriptions = new Map<string, SubscriptionItem>();
  private latestTicks = new Map<string, Tick>();
  private lastConnectionReport: ConnectionCheckReport | null = null;
  private aggregationCache = new Map<string, AggregationResult>();
  private flushTimer: NodeJS.Timeout | null = null;
  private healthTimer: NodeJS.Timeout | null = null;

  constructor(repo?: MarketDataRepository, options?: MarketServiceOptions) {
    super();
    this.repo = repo ?? new SqliteMarketDataRepository(getAppPaths().sqlitePath);
    this.nowFn = options?.now ?? (() => Date.now());

    const cfg = getConfiguredDataSource();
    this.dataSourceError = options?.dataSourceError ?? cfg.error;

    this.activeProvider = options?.angelProvider ?? new AngelSmartApiClient();
    this.loginStatus = this.dataSourceError ? 'error' : 'logged_out';
    if (this.dataSourceError) {
      this.lastError = this.dataSourceError;
    }

    this.candleBuilder = new CandleBuilder({
      onCandleClose: (candle) => {
        if (!this.shouldBuildCandlesFromTicks()) return;
        try {
          this.repo.upsertCandles([candle]);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          logger.error('candle-builder', `Failed to persist closed candle: ${msg}`);
        }
        this.emit('candle_closed', candle);
      },
      onFormingUpdate: (forming) => {
        if (!this.shouldBuildCandlesFromTicks()) return;
        this.emit('forming_candle', forming);
      },
    });
  }

  private shouldBuildCandlesFromTicks(nowUtc = this.nowFn()): boolean {
    const holidays = getHolidayDateSet();
    return isMarketOpenIST(nowUtc, holidays);
  }

  async initialize(): Promise<void> {
    this.subscriptions.set(`NSE:${NIFTY_50_TOKEN}`, {
      token: NIFTY_50_TOKEN,
      exchange: 'NSE',
      symbol: 'Nifty 50',
    });

    // Only build/flush candles during NSE trading hours.
    this.flushTimer = setInterval(() => {
      const now = this.nowFn();
      if (this.shouldBuildCandlesFromTicks(now)) {
        this.candleBuilder.flushExpired(now);
      } else {
        this.candleBuilder.reset();
      }
    }, 1000);

    // Push health updates periodically so 60s stale-tick and market-hours badges stay accurate.
    this.healthTimer = setInterval(() => {
      this.emit('health', this.getHealthStatus());
    }, 5000);

    if (this.dataSourceError) {
      this.loginStatus = 'error';
      this.feedStatus = 'error';
      this.lastError = this.dataSourceError;
      logger.error('market-service', this.dataSourceError);
      this.emit('health', this.getHealthStatus());
      return;
    }

    if (!areAngelEnvVarsPresent()) {
      const missing = getEnvStatus()
        .filter((k) => !k.present)
        .map((k) => k.name);
      const msg = `Angel One credentials are missing in .env: ${missing.join(', ')}.`;
      this.loginStatus = 'logged_out';
      this.feedStatus = 'disconnected';
      this.lastError = msg;
      logger.warn('market-service', msg);
      this.emit('health', this.getHealthStatus());
      return;
    }

    try {
      await this.activeProvider.login();
      this.loginStatus = 'authenticated';
      this.lastError = null;
      const profile = await this.activeProvider.getProfile();
      this.profileName = `${profile.name} (${profile.clientCode})`;
      logger.info(
        'market-service',
        `Authenticated with Angel One SmartAPI as ${this.profileName}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.loginStatus = 'error';
      this.feedStatus = 'error';
      this.lastError = `Angel One login failed: ${msg}`;
      logger.error('market-service', this.lastError);
      this.emit('health', this.getHealthStatus());
      return;
    }

    try {
      const instruments = await this.activeProvider.loadInstruments(false);
      this.repo.upsertInstruments(instruments);
      this.repo.setMeta(META_INSTRUMENTS_REFRESH, String(this.nowFn()));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = `Instrument master load failed: ${msg}`;
      logger.error('market-service', this.lastError);
    }

    try {
      await this.startFeed();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.feedStatus = 'error';
      this.lastError = `WebSocket connection failed: ${msg}`;
      logger.error('market-service', this.lastError);
      this.emit('health', this.getHealthStatus());
    }
  }

  shutdown(): void {
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.activeProvider.disconnect();
    this.repo.close();
  }

  getDataSource(): DataSource {
    return this.dataSource;
  }

  getDataMode(): DataMode {
    return 'LIVE';
  }

  getHealthStatus(): HealthStatus {
    const now = this.nowFn();
    const holidays = getHolidayDateSet();
    const marketOpen = isMarketOpenIST(now, holidays);
    const secondsSinceLastTick =
      this.lastTickUtc !== null ? Math.max(0, Math.floor((now - this.lastTickUtc) / 1000)) : null;
    const staleTickWarning =
      marketOpen &&
      this.feedStatus === 'connected' &&
      (this.lastTickUtc === null || now - this.lastTickUtc > LIVE_TICK_MAX_AGE_MS);

    const badgeStatus = computeBadgeStatus({
      dataSource: this.dataSource,
      feedStatus: this.feedStatus,
      marketOpen,
      lastTickUtc: this.lastTickUtc,
      nowUtc: now,
    });

    const lastRefreshRaw = this.repo.getMeta(META_INSTRUMENTS_REFRESH);

    return {
      dataSource: this.dataSource,
      dataSourceError: this.dataSourceError,
      badgeStatus,
      dataMode: this.getDataMode(),
      loginStatus: this.loginStatus,
      feedStatus: this.feedStatus,
      lastError: this.lastError,
      lastTickUtc: this.lastTickUtc,
      secondsSinceLastTick,
      marketOpen,
      staleTickWarning,
      reconnectCount: this.reconnectCount,
      subscriptions: Array.from(this.subscriptions.values()),
      instrumentCount: this.repo.getInstrumentCount(),
      lastInstrumentRefreshUtc: lastRefreshRaw ? Number(lastRefreshRaw) : null,
      envConfigured: areAngelEnvVarsPresent(),
      envStatus: getEnvStatus(),
      serverTimeUtc: now,
      profileName: this.profileName,
    };
  }

  getLatestTicks(): Tick[] {
    return Array.from(this.latestTicks.values());
  }

  getFormingCandles(): FormingCandle[] {
    if (!this.shouldBuildCandlesFromTicks()) return [];
    return this.candleBuilder.getAllFormingCandles();
  }

  getLastConnectionReport(): ConnectionCheckReport | null {
    return this.lastConnectionReport;
  }

  searchInstruments(params: {
    query?: string;
    instrumentType?: InstrumentType;
    exchange?: ExchangeSegment;
    limit?: number;
  }): Instrument[] {
    return this.repo.searchInstruments(params);
  }

  async refreshInstruments(force = true): Promise<{
    count: number;
    mode: DataMode;
    lastRefreshUtc: number;
  }> {
    if (this.loginStatus !== 'authenticated') {
      throw new Error(
        this.lastError || 'Angel One is not authenticated. Fix login before refreshing instruments.'
      );
    }
    const list = await this.activeProvider.loadInstruments(force);
    const count = this.repo.upsertInstruments(list);
    const now = this.nowFn();
    this.repo.setMeta(META_INSTRUMENTS_REFRESH, String(now));
    this.emit('health', this.getHealthStatus());
    return { count, mode: this.getDataMode(), lastRefreshUtc: now };
  }

  async getCandles(params: {
    token: string;
    exchange: ExchangeSegment;
    timeframe: Timeframe;
    fromUtc: number;
    toUtc: number;
    forceRefresh?: boolean;
  }): Promise<CandleQueryResponse> {
    // If Angel One login failed or is not authenticated, fail loudly with the exact reason
    // and return NO prices or candles at all.
    if (this.loginStatus !== 'authenticated') {
      throw new Error(
        this.lastError ||
          'Angel One login has not succeeded. Check Connection Test and .env credentials.'
      );
    }

    const instrument = this.repo.getInstrumentByToken(params.token, params.exchange);
    const isIndex = instrument?.instrumentType === 'INDEX';
    const baseTf = getBaseTimeframe(params.timeframe);
    const isDerived = !isNativeTimeframe(params.timeframe);

    // Always read/fetch/store strictly the NATIVE base timeframe in SQLite.
    // Aggregated timeframes are derived on the fly and never persisted as separate truth.
    let baseCandles = this.repo.getCandles({
      token: params.token,
      exchange: params.exchange,
      timeframe: baseTf,
      fromUtc: params.fromUtc,
      toUtc: params.toUtc,
    });

    let fetchedFromProvider = false;
    let chunksFetched = 0;

    if (params.forceRefresh || baseCandles.length === 0) {
      let fetched;
      try {
        fetched = await this.activeProvider.fetchHistoricalCandles({
          token: params.token,
          exchange: params.exchange,
          timeframe: baseTf,
          fromUtc: params.fromUtc,
          toUtc: params.toUtc,
          isIndex,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const fullMsg = `Historical candle fetch failed: ${msg}`;
        this.lastError = fullMsg;
        logger.error('market-service', fullMsg);
        this.emit('health', this.getHealthStatus());
        throw new Error(fullMsg);
      }

      chunksFetched = fetched.chunksFetched;
      fetchedFromProvider = true;

      if (fetched.candles.length > 0) {
        this.repo.upsertCandles(fetched.candles);
      }

      baseCandles = this.repo.getCandles({
        token: params.token,
        exchange: params.exchange,
        timeframe: baseTf,
        fromUtc: params.fromUtc,
        toUtc: params.toUtc,
      });
    }

    const holidays = getHolidayDateSet();
    const nowUtc = this.nowFn();
    const marketOpen = isMarketOpenIST(nowUtc, holidays);
    // Do not expose forming/animating candles when market is closed.
    const formingCandle = marketOpen
      ? this.candleBuilder.getFormingCandle(params.token, params.timeframe)
      : null;

    if (!isDerived) {
      const { candles: checked, lastBarIncomplete } = aggregateCandles(baseCandles, baseTf, {
        holidayDates: holidays,
        nowUtc,
      });
      return {
        token: params.token,
        exchange: params.exchange,
        timeframe: params.timeframe,
        mode: this.getDataMode(),
        isIndex,
        fromUtc: params.fromUtc,
        toUtc: params.toUtc,
        fetchedFromProvider,
        chunksFetched,
        candles: checked.map(({ isComplete: _ic, ...c }) => c),
        formingCandle,
        lastBarIncomplete,
      };
    }

    // In-memory cache keyed by series + base range signature + current minute + holiday count
    const firstTs = baseCandles[0]?.timestampUtc ?? 0;
    const lastTs = baseCandles[baseCandles.length - 1]?.timestampUtc ?? 0;
    const minuteBucket = Math.floor(nowUtc / 60000);
    const cacheKey = `${params.exchange}:${params.token}:${params.timeframe}:${baseCandles.length}:${firstTs}:${lastTs}:${holidays.size}:${minuteBucket}`;

    let agg = this.aggregationCache.get(cacheKey);
    if (!agg) {
      agg = aggregateCandles(baseCandles, params.timeframe, {
        holidayDates: holidays,
        nowUtc,
      });
      if (this.aggregationCache.size > 60) {
        const oldestKey = this.aggregationCache.keys().next().value;
        if (oldestKey) this.aggregationCache.delete(oldestKey);
      }
      this.aggregationCache.set(cacheKey, agg);
    }

    return {
      token: params.token,
      exchange: params.exchange,
      timeframe: params.timeframe,
      mode: this.getDataMode(),
      isIndex,
      fromUtc: params.fromUtc,
      toUtc: params.toUtc,
      fetchedFromProvider,
      chunksFetched,
      candles: agg.candles.map(({ isComplete: _ic, ...c }) => c),
      formingCandle: null,
      derivedFrom: baseTf,
      lastBarIncomplete: agg.lastBarIncomplete,
    };
  }

  getStrategies(): StrategyRegistryItem[] {
    const discovered = discoverStrategies();
    const prefs = this.repo.getStrategyPrefs();
    const prefMap = new Map(prefs.map((p) => [p.id, p]));
    return discovered.map((d) => {
      const p = prefMap.get(d.id);
      return {
        id: d.id,
        name: d.name,
        folder: d.folder,
        enabled: p?.enabled ?? false,
        showOverlays: p?.showOverlays ?? false,
        updatedAtUtc: p?.updatedAtUtc ?? null,
      };
    });
  }

  updateStrategyPref(
    id: string,
    patch: { enabled?: boolean; showOverlays?: boolean }
  ): StrategyRegistryItem {
    const existingPrefs = new Map(this.repo.getStrategyPrefs().map((p) => [p.id, p]));
    const prev = existingPrefs.get(id);
    const saved = this.repo.upsertStrategyPref({
      id,
      enabled: patch.enabled ?? prev?.enabled ?? false,
      showOverlays: patch.showOverlays ?? prev?.showOverlays ?? false,
      updatedAtUtc: this.nowFn(),
    });
    const discovered = discoverStrategies().find((s) => s.id === id);
    return {
      id,
      name: discovered?.name ?? id,
      folder: discovered?.folder ?? `src/strategies/${id}`,
      enabled: saved.enabled,
      showOverlays: saved.showOverlays,
      updatedAtUtc: saved.updatedAtUtc,
    };
  }

  runDataQualityCheck(params: {
    token: string;
    exchange: ExchangeSegment;
    timeframe: Timeframe;
    fromUtc?: number;
    toUtc?: number;
  }): QualityReport {
    const candles = this.repo.getCandles({
      token: params.token,
      exchange: params.exchange,
      timeframe: params.timeframe,
      fromUtc: params.fromUtc,
      toUtc: params.toUtc,
    });

    const report = analyzeCandles(candles, {
      token: params.token,
      exchange: params.exchange,
      timeframe: params.timeframe,
      holidayDates: getHolidayDateSet(),
    });

    logger.info(
      'data-quality',
      `Checked ${report.totalStored} ${params.timeframe} candles for ${params.exchange}:${params.token} — ${report.issues.length} issue(s), ${report.completenessPct}% complete`
    );

    return report;
  }

  getDrawings(params: {
    token: string;
    exchange: ExchangeSegment;
    timeframe: Timeframe;
  }): DrawingRecord[] {
    return this.repo.getDrawings(params);
  }

  saveDrawings(
    token: string,
    exchange: ExchangeSegment,
    timeframe: Timeframe,
    drawings: DrawingRecord[]
  ): number {
    return this.repo.replaceDrawingsForSeries(token, exchange, timeframe, drawings);
  }

  deleteDrawing(id: string): boolean {
    return this.repo.deleteDrawing(id);
  }

  async startFeed(): Promise<void> {
    if (this.loginStatus !== 'authenticated') {
      const msg =
        this.lastError ||
        'Cannot start Angel One WebSocket feed before login succeeds.';
      this.feedStatus = 'error';
      this.emit('health', this.getHealthStatus());
      throw new Error(msg);
    }

    await this.activeProvider.connectWebSocket({
      onTick: (tick) => {
        const now = this.nowFn();
        this.lastTickUtc = tick.timestampUtc;
        this.latestTicks.set(`${tick.exchange}:${tick.token}`, tick);
        if (this.shouldBuildCandlesFromTicks(now)) {
          this.candleBuilder.processTick(tick);
        }
        this.emit('tick', tick);
      },
      onStatusChange: (status, err) => {
        this.feedStatus = status;
        if (err !== undefined) {
          this.lastError = err;
        }
        this.emit('health', this.getHealthStatus());
      },
      onReconnect: () => {
        this.reconnectCount += 1;
        this.emit('health', this.getHealthStatus());
      },
    });

    const items = Array.from(this.subscriptions.values());
    if (items.length > 0) {
      this.activeProvider.subscribe(items);
    }
    this.emit('health', this.getHealthStatus());
  }

  stopFeed(): void {
    this.activeProvider.disconnect();
    this.feedStatus = 'disconnected';
    this.emit('health', this.getHealthStatus());
  }

  subscribeInstruments(items: SubscriptionItem[]): void {
    const enriched = items.map((item) => {
      const inst = this.repo.getInstrumentByToken(item.token, item.exchange);
      return {
        token: item.token,
        exchange: item.exchange,
        symbol: item.symbol ?? inst?.symbol,
      };
    });
    for (const item of enriched) {
      this.subscriptions.set(`${item.exchange}:${item.token}`, item);
    }
    if (this.loginStatus === 'authenticated') {
      this.activeProvider.subscribe(enriched);
    }
    this.emit('health', this.getHealthStatus());
  }

  async switchMode(_mode: DataMode): Promise<HealthStatus> {
    throw new Error(
      'Angel One SmartAPI is the only supported data source. Simulated data sources have been removed.'
    );
  }

  /**
   * Run the full 7-step diagnostic Connection Test checklist against Angel One SmartAPI.
   */
  async runConnectionTest(): Promise<ConnectionCheckReport> {
    const envStatus = getEnvStatus();
    const envOk = envStatus.every((e) => e.present);
    const missingEnv = envStatus.filter((e) => !e.present).map((e) => e.name);
    const mode = this.getDataMode();

    const steps: ConnectionCheckStep[] = [
      {
        id: 'env_vars',
        label: 'Environment variables present',
        description:
          'Verify ANGEL_API_KEY, ANGEL_CLIENT_CODE, ANGEL_MPIN, and ANGEL_TOTP_SECRET in .env',
        status: 'pending',
        durationMs: null,
        message: '',
        error: null,
      },
      {
        id: 'login',
        label: 'Login',
        description: 'Authenticate via client code, MPIN, and generated TOTP',
        status: 'pending',
        durationMs: null,
        message: '',
        error: null,
      },
      {
        id: 'profile',
        label: 'Profile fetch',
        description: 'Call getProfile to verify active session token and headers',
        status: 'pending',
        durationMs: null,
        message: '',
        error: null,
      },
      {
        id: 'instrument_master',
        label: 'Instrument master loaded',
        description: 'Download/read cached OpenAPIScripMaster.json and populate SQLite',
        status: 'pending',
        durationMs: null,
        message: '',
        error: null,
      },
      {
        id: 'historical_fetch',
        label: 'Historical fetch (5 days Nifty 5m)',
        description: 'Fetch 5 days of Nifty 50 5-minute candles and store in SQLite',
        status: 'pending',
        durationMs: null,
        message: '',
        error: null,
      },
      {
        id: 'websocket_connect',
        label: 'WebSocket connected',
        description: 'Open market data WebSocket stream and subscribe to Nifty 50',
        status: 'pending',
        durationMs: null,
        message: '',
        error: null,
      },
      {
        id: 'first_tick',
        label: 'First tick received',
        description: 'Confirm a valid LTP tick arrives within 10 seconds',
        status: 'pending',
        durationMs: null,
        message: '',
        error: null,
      },
    ];

    const stepMap = Object.fromEntries(steps.map((s) => [s.id, s])) as Record<
      ConnectionCheckStep['id'],
      ConnectionCheckStep
    >;

    const targetProvider = this.activeProvider;
    logger.info(
      'connection-test',
      'Starting 7-step connection check against Angel One SmartAPI'
    );

    // Step 1: Env vars
    const t0 = this.nowFn();
    if (this.dataSourceError) {
      stepMap.env_vars.status = 'fail';
      stepMap.env_vars.error = this.dataSourceError;
      this.loginStatus = 'error';
      this.feedStatus = 'error';
      this.lastError = this.dataSourceError;
    } else if (envOk) {
      stepMap.env_vars.status = 'pass';
      stepMap.env_vars.message =
        'All 4 Angel One credentials found in .env (values kept strictly server-side).';
    } else {
      const msg = `Missing required Angel One keys in .env: ${missingEnv.join(', ')}.`;
      stepMap.env_vars.status = 'fail';
      stepMap.env_vars.error = msg;
      this.loginStatus = 'logged_out';
      this.feedStatus = 'disconnected';
      this.lastError = msg;
    }
    stepMap.env_vars.durationMs = Math.max(0, this.nowFn() - t0);

    if (stepMap.env_vars.status === 'fail') {
      for (const id of [
        'login',
        'profile',
        'instrument_master',
        'historical_fetch',
        'websocket_connect',
        'first_tick',
      ] as const) {
        stepMap[id].status = 'skipped';
        stepMap[id].error = 'Skipped because required .env configuration failed.';
        stepMap[id].durationMs = 0;
      }
      const report: ConnectionCheckReport = {
        runAtUtc: this.nowFn(),
        mode,
        overallPassed: false,
        steps,
      };
      this.lastConnectionReport = report;
      this.emit('health', this.getHealthStatus());
      return report;
    }

    // Step 2: Login
    let loggedIn = false;
    const t1 = this.nowFn();
    try {
      await targetProvider.login();
      loggedIn = true;
      stepMap.login.status = 'pass';
      stepMap.login.message = 'Authenticated with Angel One SmartAPI using generated TOTP.';
      this.loginStatus = 'authenticated';
      this.lastError = null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      stepMap.login.status = 'fail';
      stepMap.login.error = msg;
      this.loginStatus = 'error';
      this.feedStatus = 'error';
      this.lastError = `Angel One login failed: ${msg}`;
      logger.error('connection-test', this.lastError);
    }
    stepMap.login.durationMs = Math.max(0, this.nowFn() - t1);

    // Step 3: Profile
    const t2 = this.nowFn();
    if (!loggedIn) {
      stepMap.profile.status = 'skipped';
      stepMap.profile.error = 'Skipped because login failed.';
    } else {
      try {
        const profile = await targetProvider.getProfile();
        this.profileName = `${profile.name} (${profile.clientCode})`;
        stepMap.profile.status = 'pass';
        stepMap.profile.message = `Profile verified: ${profile.name} · Exchanges: ${profile.exchanges.join(', ') || 'NSE'}`;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        stepMap.profile.status = 'fail';
        stepMap.profile.error = msg;
        logger.error('connection-test', `Profile check failed: ${msg}`);
      }
    }
    stepMap.profile.durationMs = Math.max(0, this.nowFn() - t2);

    // Step 4: Instrument master
    const t3 = this.nowFn();
    if (!loggedIn) {
      stepMap.instrument_master.status = 'skipped';
      stepMap.instrument_master.error = 'Skipped because login failed.';
    } else {
      try {
        const instruments = await targetProvider.loadInstruments(false);
        const count = this.repo.upsertInstruments(instruments);
        this.repo.setMeta(META_INSTRUMENTS_REFRESH, String(this.nowFn()));
        stepMap.instrument_master.status = 'pass';
        stepMap.instrument_master.message = `Loaded ${formatNumberIN(count)} instruments into SQLite.`;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        stepMap.instrument_master.status = 'fail';
        stepMap.instrument_master.error = msg;
        logger.error('connection-test', `Instrument master check failed: ${msg}`);
      }
    }
    stepMap.instrument_master.durationMs = Math.max(0, this.nowFn() - t3);

    // Step 5: Historical fetch of 5 days of Nifty 5m candles
    const t4 = this.nowFn();
    if (!loggedIn) {
      stepMap.historical_fetch.status = 'skipped';
      stepMap.historical_fetch.error = 'Skipped because login failed.';
    } else {
      try {
        const toUtc = this.nowFn();
        const fromUtc = toUtc - 7 * MS_PER_DAY;
        const res = await targetProvider.fetchHistoricalCandles({
          token: NIFTY_50_TOKEN,
          exchange: 'NSE',
          timeframe: '5m',
          fromUtc,
          toUtc,
          isIndex: true,
        });
        if (res.candles.length > 0) {
          this.repo.upsertCandles(res.candles);
          stepMap.historical_fetch.status = 'pass';
          stepMap.historical_fetch.message = `Fetched and stored ${res.candles.length} Nifty 50 5m candles across ${res.chunksFetched} chunk(s).`;
        } else {
          const msg =
            'API returned 0 candles for Nifty 50 (token 99926000) over the last 7 calendar days.';
          stepMap.historical_fetch.status = 'fail';
          stepMap.historical_fetch.error = msg;
          this.lastError = msg;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        stepMap.historical_fetch.status = 'fail';
        stepMap.historical_fetch.error = msg;
        this.lastError = `Historical fetch failed: ${msg}`;
        logger.error('connection-test', this.lastError);
      }
    }
    stepMap.historical_fetch.durationMs = Math.max(0, this.nowFn() - t4);

    // Step 6 & 7: WebSocket connected & first tick received
    const t5 = this.nowFn();
    if (!loggedIn) {
      stepMap.websocket_connect.status = 'skipped';
      stepMap.websocket_connect.error = 'Skipped because login failed.';
      stepMap.first_tick.status = 'skipped';
      stepMap.first_tick.error = 'Skipped because WebSocket was not connected.';
      stepMap.websocket_connect.durationMs = 0;
      stepMap.first_tick.durationMs = 0;
    } else {
      let receivedFirstTick: Tick | null = null;
      let resolveTick: ((t: Tick) => void) | null = null;
      const tickPromise = new Promise<Tick>((resolve) => {
        resolveTick = resolve;
      });

      try {
        await targetProvider.connectWebSocket({
          onTick: (tick) => {
            const now = this.nowFn();
            this.lastTickUtc = tick.timestampUtc;
            this.latestTicks.set(`${tick.exchange}:${tick.token}`, tick);
            if (this.shouldBuildCandlesFromTicks(now)) {
              this.candleBuilder.processTick(tick);
            }
            this.emit('tick', tick);
            if (!receivedFirstTick) {
              receivedFirstTick = tick;
              resolveTick?.(tick);
            }
          },
          onStatusChange: (status, err) => {
            this.feedStatus = status;
            if (err !== undefined) this.lastError = err;
            this.emit('health', this.getHealthStatus());
          },
          onReconnect: () => {
            this.reconnectCount += 1;
            this.emit('health', this.getHealthStatus());
          },
        });

        targetProvider.subscribe([
          { token: NIFTY_50_TOKEN, exchange: 'NSE', symbol: 'Nifty 50' },
        ]);
        this.subscriptions.set(`NSE:${NIFTY_50_TOKEN}`, {
          token: NIFTY_50_TOKEN,
          exchange: 'NSE',
          symbol: 'Nifty 50',
        });

        stepMap.websocket_connect.status = 'pass';
        stepMap.websocket_connect.message =
          'SmartWebSocket V2 connected and subscribed to Nifty 50.';
        stepMap.websocket_connect.durationMs = Math.max(0, this.nowFn() - t5);

        const t6 = this.nowFn();
        const timeoutPromise = new Promise<null>((resolve) =>
          setTimeout(() => resolve(null), 10000)
        );
        const first = await Promise.race([tickPromise, timeoutPromise]);
        if (first) {
          stepMap.first_tick.status = 'pass';
          stepMap.first_tick.message = `Received ${first.mode} tick for ${first.exchange}:${first.token} at LTP ${first.ltp.toFixed(2)}.`;
        } else {
          stepMap.first_tick.status = 'fail';
          stepMap.first_tick.error =
            'No tick arrived within 10 seconds (if market is currently closed, live NSE feeds pause ticks until 09:15 IST).';
        }
        stepMap.first_tick.durationMs = Math.max(0, this.nowFn() - t6);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        stepMap.websocket_connect.status = 'fail';
        stepMap.websocket_connect.error = msg;
        stepMap.websocket_connect.durationMs = Math.max(0, this.nowFn() - t5);
        stepMap.first_tick.status = 'skipped';
        stepMap.first_tick.error = 'Skipped because WebSocket connection failed.';
        stepMap.first_tick.durationMs = 0;
        this.feedStatus = 'error';
        this.lastError = `WebSocket connection failed: ${msg}`;
        logger.error('connection-test', this.lastError);
      }
    }

    const overallPassed = steps.every((s) => s.status === 'pass');
    const report: ConnectionCheckReport = {
      runAtUtc: this.nowFn(),
      mode,
      overallPassed,
      steps,
    };
    this.lastConnectionReport = report;
    this.emit('health', this.getHealthStatus());
    logger.info(
      'connection-test',
      `Connection check finished: ${overallPassed ? 'ALL PASSED' : 'ISSUES FOUND'}`
    );
    return report;
  }
}
