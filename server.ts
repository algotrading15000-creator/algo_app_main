import express, { type Request, type Response } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { WebSocketServer, WebSocket } from 'ws';
import { z } from 'zod';
import {
  ALL_TIMEFRAMES,
  type Candle,
  type ExchangeSegment,
  type FormingCandle,
  type HealthStatus,
  type InstrumentType,
  type LogEntry,
  type LogLevel,
  type Tick,
  type Timeframe,
  type WsServerMessage,
} from './src/shared/types.ts';
import type { DrawingRecord } from './src/shared/drawingTypes.ts';
import { MS_PER_DAY, formatISTDate } from './src/shared/time.ts';
import {
  getAppPaths,
  getHolidayDateSet,
  getServerPort,
  loadHolidayCalendar,
  saveHolidayCalendar,
} from './server/config.ts';
import { logger } from './server/logger.ts';
import { MarketService } from './server/marketService.ts';
import { readStrategyTemplateReadme } from './server/strategyRegistry.ts';
import { PaperStore } from './server/db/paperStore.ts';
import { PaperBroker } from './server/paper/paperBroker.ts';
import { ReportService } from './server/reports/scheduler.ts';
import type { ChargeConfig, PlaceOrderRequest } from './src/shared/paperTypes.ts';

const TimeframeSchema = z.enum(ALL_TIMEFRAMES as [Timeframe, ...Timeframe[]]);
const ExchangeSchema = z.enum(['NSE', 'NFO']);
const InstrumentTypeSchema = z.enum(['INDEX', 'EQUITY', 'FUTURES']);
const LogLevelSchema = z.enum(['info', 'warn', 'error', 'debug']);

const HolidaySchema = z.object({
  exchange: z.string().min(1).default('NSE'),
  note: z.string().optional(),
  holidays: z.array(
    z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
      description: z.string().min(1).max(160),
    })
  ),
});

const DataQualityBodySchema = z.object({
  token: z.string().min(1).max(32),
  exchange: ExchangeSchema,
  timeframe: TimeframeSchema,
  fromUtc: z.number().finite().optional(),
  toUtc: z.number().finite().optional(),
});

const SubscribeBodySchema = z.object({
  items: z
    .array(
      z.object({
        token: z.string().min(1).max(32),
        exchange: ExchangeSchema,
        symbol: z.string().max(64).optional(),
      })
    )
    .min(1)
    .max(50),
});

const DrawingRecordSchema = z.object({
  id: z.string().min(1).max(80),
  token: z.string().min(1).max(32),
  exchange: ExchangeSchema,
  timeframe: TimeframeSchema,
  type: z.enum([
    'trendline',
    'ray',
    'horizontal_line',
    'horizontal_ray',
    'vertical_line',
    'rectangle',
    'fib_retracement',
    'long_position',
    'short_position',
    'price_range',
    'date_range',
    'date_price_range',
    'text',
  ]),
  points: z
    .array(
      z.object({
        timeSec: z.number().finite(),
        price: z.number().finite(),
      })
    )
    .min(1)
    .max(6),
  style: z.object({
    color: z.string().min(1).max(32),
    lineWidth: z.number().min(1).max(6),
    lineStyle: z.enum(['solid', 'dashed', 'dotted']),
    fillColor: z.string().max(32).optional(),
    fillOpacity: z.number().min(0).max(1).optional(),
    fibLevels: z
      .array(
        z.object({
          level: z.number().finite(),
          color: z.string().max(32),
          enabled: z.boolean(),
        })
      )
      .max(16)
      .optional(),
    fontSize: z.number().min(9).max(32).optional(),
  }),
  text: z.string().max(500).optional(),
  createdAtUtc: z.number().finite(),
  updatedAtUtc: z.number().finite(),
});

const SaveDrawingsBodySchema = z.object({
  token: z.string().min(1).max(32),
  exchange: ExchangeSchema,
  timeframe: TimeframeSchema,
  drawings: z.array(DrawingRecordSchema).max(500),
});

async function bootstrap() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/live' });
  const marketService = new MarketService();

  const broadcast = (msg: WsServerMessage) => {
    const payload = JSON.stringify(msg);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  };

  marketService.on('tick', (tick: Tick) => {
    broadcast({ type: 'tick', tick });
  });
  marketService.on('forming_candle', (candle: FormingCandle) => {
    broadcast({ type: 'forming_candle', candle });
  });
  marketService.on('candle_closed', (candle: Candle) => {
    broadcast({ type: 'candle_closed', candle });
  });
  marketService.on('health', (health: HealthStatus) => {
    broadcast({ type: 'health', health });
  });
  logger.on('entry', (entry: LogEntry) => {
    broadcast({ type: 'log', entry });
  });

  wss.on('connection', (socket) => {
    const snapshot: WsServerMessage = {
      type: 'snapshot',
      health: marketService.getHealthStatus(),
      ticks: marketService.getLatestTicks(),
      formingCandles: marketService.getFormingCandles(),
      logs: logger.getEntries({ limit: 150 }),
    };
    socket.send(JSON.stringify(snapshot));
  });

  await marketService.initialize();

  const paths = getAppPaths();
  const paperStore = new PaperStore(paths.sqlitePath);
  const paperBroker = new PaperBroker({
    store: paperStore,
    getDataSource: () => marketService.getDataSource(),
    getHolidayDates: () => getHolidayDateSet(),
    getInstrument: (token, exchange) => {
      const items = marketService.searchInstruments({ query: token, exchange, limit: 25 });
      return items.find((i) => i.token === token && i.exchange === exchange) ?? null;
    },
    getLatestTick: (token, exchange) => {
      const ticks = marketService.getLatestTicks();
      return ticks.find((t) => t.token === token && t.exchange === exchange) ?? null;
    },
  });

  // Forward live ticks into PaperBroker for SL/target/limit fills & MTM snapshots
  marketService.on('tick', (tick: Tick) => {
    paperBroker.onTick(tick).catch((err) => {
      logger.error('paper', `Tick handling error: ${(err as Error).message}`);
    });
  });

  // Periodic auto square-off check (every 15 seconds)
  const squareOffTimer = setInterval(() => {
    paperBroker.checkAutoSquareOff().catch((err) => {
      logger.error('paper', `Auto square-off check failed: ${(err as Error).message}`);
    });
  }, 15_000);
  squareOffTimer.unref?.();

  const reportService = new ReportService({
    store: paperStore,
    broker: paperBroker,
    reportsDir: paths.reportsDir,
    getHolidayDates: () => getHolidayDateSet(),
    getDataSource: () => marketService.getDataSource(),
    getFeedHealth: () => {
      const h = marketService.getHealthStatus();
      return {
        dataSource: h.dataSource,
        wsConnected: h.feedStatus === 'connected',
        lastTickUtc: h.lastTickUtc,
        gapCount: 0,
        statusMessage: h.lastError ?? (h.feedStatus === 'connected' ? 'Feed connected' : `Feed ${h.feedStatus}`),
      };
    },
  });
  reportService.start();

  // --- REST API ---

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json(marketService.getHealthStatus());
  });

  app.get('/api/logs', (req: Request, res: Response) => {
    const rawLevel = typeof req.query.level === 'string' && req.query.level !== '' ? req.query.level : undefined;
    const parsedLevel = rawLevel ? LogLevelSchema.safeParse(rawLevel) : null;
    if (parsedLevel && !parsedLevel.success) {
      res.status(400).json({ error: 'Invalid log level' });
      return;
    }
    const limit = Math.min(Math.max(Number(req.query.limit ?? 200) || 200, 1), 500);
    res.json({
      entries: logger.getEntries({
        level: parsedLevel?.success ? (parsedLevel.data as LogLevel) : undefined,
        limit,
      }),
    });
  });

  app.get('/api/holidays', (_req: Request, res: Response) => {
    try {
      res.json(loadHolidayCalendar());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: `Failed to read NSE holidays JSON: ${msg}` });
    }
  });

  app.put('/api/holidays', (req: Request, res: Response) => {
    const parsed = HolidaySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid holiday calendar JSON', details: parsed.error.issues });
      return;
    }
    try {
      const saved = saveHolidayCalendar(parsed.data);
      logger.info('holidays', `Updated NSE holiday calendar (${saved.holidays.length} dates)`);
      res.json(saved);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: `Failed to save NSE holidays JSON: ${msg}` });
    }
  });

  app.get('/api/instruments', (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const rawType = typeof req.query.type === 'string' && req.query.type !== '' ? req.query.type : undefined;
    const rawExchange =
      typeof req.query.exchange === 'string' && req.query.exchange !== '' ? req.query.exchange : undefined;

    const parsedType = rawType ? InstrumentTypeSchema.safeParse(rawType) : null;
    if (parsedType && !parsedType.success) {
      res.status(400).json({ error: 'Invalid instrument type' });
      return;
    }
    const parsedExchange = rawExchange ? ExchangeSchema.safeParse(rawExchange) : null;
    if (parsedExchange && !parsedExchange.success) {
      res.status(400).json({ error: 'Invalid exchange segment' });
      return;
    }

    const limit = Math.min(Math.max(Number(req.query.limit ?? 150) || 150, 1), 500);
    const items = marketService.searchInstruments({
      query: q,
      instrumentType: parsedType?.success ? (parsedType.data as InstrumentType) : undefined,
      exchange: parsedExchange?.success ? (parsedExchange.data as ExchangeSegment) : undefined,
      limit,
    });
    res.json({
      items,
      totalCount: marketService.getHealthStatus().instrumentCount,
      lastRefreshUtc: marketService.getHealthStatus().lastInstrumentRefreshUtc,
      mode: marketService.getDataMode(),
    });
  });

  app.post('/api/instruments/refresh', async (_req: Request, res: Response) => {
    try {
      const result = await marketService.refreshInstruments(true);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: msg });
    }
  });

  app.get('/api/candles', async (req: Request, res: Response) => {
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const exchangeParsed = ExchangeSchema.safeParse(req.query.exchange ?? 'NSE');
    const timeframeParsed = TimeframeSchema.safeParse(req.query.timeframe ?? '5m');

    if (!token || token.length > 32) {
      res.status(400).json({ error: 'Valid token query parameter is required' });
      return;
    }
    if (!exchangeParsed.success) {
      res.status(400).json({ error: 'Exchange must be NSE or NFO' });
      return;
    }
    if (!timeframeParsed.success) {
      res.status(400).json({ error: `Timeframe must be one of ${ALL_TIMEFRAMES.join(', ')}` });
      return;
    }

    const now = Date.now();
    const toUtc = Number(req.query.to ?? now);
    const fromUtc = Number(req.query.from ?? toUtc - 5 * MS_PER_DAY);
    if (!Number.isFinite(fromUtc) || !Number.isFinite(toUtc) || fromUtc > toUtc) {
      res.status(400).json({ error: 'Invalid from/to timestamp range' });
      return;
    }

    const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';

    try {
      const payload = await marketService.getCandles({
        token,
        exchange: exchangeParsed.data,
        timeframe: timeframeParsed.data,
        fromUtc,
        toUtc,
        forceRefresh,
      });
      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error('api-candles', msg);
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/data-quality', (req: Request, res: Response) => {
    const parsed = DataQualityBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid data quality request', details: parsed.error.issues });
      return;
    }
    try {
      const report = marketService.runDataQualityCheck(parsed.data);
      res.json(report);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/drawings', (req: Request, res: Response) => {
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const exchangeParsed = ExchangeSchema.safeParse(req.query.exchange ?? 'NSE');
    const timeframeParsed = TimeframeSchema.safeParse(req.query.timeframe ?? '5m');

    if (!token || token.length > 32) {
      res.status(400).json({ error: 'Valid token is required' });
      return;
    }
    if (!exchangeParsed.success || !timeframeParsed.success) {
      res.status(400).json({ error: 'Valid exchange and timeframe are required' });
      return;
    }

    try {
      const drawings = marketService.getDrawings({
        token,
        exchange: exchangeParsed.data,
        timeframe: timeframeParsed.data,
      });
      res.json({ drawings });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.put('/api/drawings', (req: Request, res: Response) => {
    const parsed = SaveDrawingsBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid drawings payload', details: parsed.error.issues });
      return;
    }
    try {
      const savedCount = marketService.saveDrawings(
        parsed.data.token,
        parsed.data.exchange,
        parsed.data.timeframe,
        parsed.data.drawings as DrawingRecord[]
      );
      res.json({ savedCount });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/drawings/:id', (req: Request, res: Response) => {
    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!id || id.length > 80) {
      res.status(400).json({ error: 'Invalid drawing id' });
      return;
    }
    try {
      const deleted = marketService.deleteDrawing(id);
      res.json({ deleted });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  const StrategyPrefPatchSchema = z.object({
    enabled: z.boolean().optional(),
    showOverlays: z.boolean().optional(),
  });

  app.get('/api/strategies', (_req: Request, res: Response) => {
    try {
      res.json({
        strategies: marketService.getStrategies(),
        templateReadmePath: 'src/strategies/_template/README.md',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/strategies/template-readme', (_req: Request, res: Response) => {
    try {
      res.json(readStrategyTemplateReadme());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.put('/api/strategies/:id', (req: Request, res: Response) => {
    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!id || id.length > 80 || !/^[a-zA-Z0-9_-]+$/.test(id)) {
      res.status(400).json({ error: 'Invalid strategy id' });
      return;
    }
    const parsed = StrategyPrefPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid strategy preference payload', details: parsed.error.issues });
      return;
    }
    try {
      const updated = marketService.updateStrategyPref(id, parsed.data);
      res.json({ strategy: updated });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/connection-test/last', (_req: Request, res: Response) => {
    res.json({ report: marketService.getLastConnectionReport() });
  });

  app.post('/api/connection-test/run', async (_req: Request, res: Response) => {
    try {
      const report = await marketService.runConnectionTest();
      res.json({ report });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/feed/subscribe', (req: Request, res: Response) => {
    const parsed = SubscribeBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid subscription list', details: parsed.error.issues });
      return;
    }
    marketService.subscribeInstruments(parsed.data.items);
    res.json({ subscriptions: marketService.getHealthStatus().subscriptions });
  });

  app.post('/api/feed/start', async (_req: Request, res: Response) => {
    try {
      await marketService.startFeed();
      res.json(marketService.getHealthStatus());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/feed/stop', (_req: Request, res: Response) => {
    marketService.stopFeed();
    res.json(marketService.getHealthStatus());
  });

  app.post('/api/provider/mode', (_req: Request, res: Response) => {
    res.status(400).json({
      error: 'Angel One SmartAPI is the only supported data source. Simulated data sources have been removed.',
      health: marketService.getHealthStatus(),
    });
  });

  // --- Paper Trading API ---
  const TradeSegmentSchema = z.enum(['EQUITY_INTRADAY', 'EQUITY_DELIVERY', 'FUTURES', 'OPTIONS']);
  const PlaceOrderBodySchema = z.object({
    token: z.string().min(1).max(32),
    exchange: ExchangeSchema,
    symbol: z.string().min(1).max(64),
    instrumentType: z.enum(['INDEX', 'EQUITY', 'FUTURES', 'OPTIONS']),
    segment: TradeSegmentSchema.optional(),
    side: z.enum(['BUY', 'SELL']),
    orderType: z.enum(['MARKET', 'LIMIT', 'STOP_LOSS']),
    quantityLots: z.number().int().positive().max(10000),
    lotSize: z.number().int().positive().max(100000).optional(),
    tickSize: z.number().positive().max(100).optional(),
    limitPrice: z.number().positive().nullable().optional(),
    triggerPrice: z.number().positive().nullable().optional(),
    stopLossPrice: z.number().positive().nullable().optional(),
    targetPrice: z.number().positive().nullable().optional(),
    referencePrice: z.number().positive().nullable().optional(),
    reduceOnly: z.boolean().optional(),
    origin: z.enum(['MANUAL', 'AUTO']).optional(),
  });

  const SegmentChargeRatesSchema = z.object({
    brokerageFlatPerOrder: z.number().min(0).max(10000),
    brokeragePct: z.number().min(0).max(10),
    brokerageCapPerOrder: z.number().min(0).max(10000),
    sttCttBuyPct: z.number().min(0).max(10),
    sttCttSellPct: z.number().min(0).max(10),
    exchangeTxPct: z.number().min(0).max(10),
    sebiTurnoverPct: z.number().min(0).max(10),
    stampDutyBuyPct: z.number().min(0).max(10),
    stampDutySellPct: z.number().min(0).max(10),
    gstPct: z.number().min(0).max(50),
    otherChargesFlat: z.number().min(0).max(10000),
    otherChargesPct: z.number().min(0).max(10),
  });

  const ChargeConfigSchema = z.object({
    preset: z.enum(['ZERO', 'FLAT_PER_ORDER', 'PERCENT_WITH_CAP', 'CUSTOM']),
    verified: z.boolean(),
    note: z.string().max(400),
    segments: z.object({
      EQUITY_INTRADAY: SegmentChargeRatesSchema,
      EQUITY_DELIVERY: SegmentChargeRatesSchema,
      FUTURES: SegmentChargeRatesSchema,
      OPTIONS: SegmentChargeRatesSchema,
    }),
  });

  const RiskSettingsSchema = z.object({
    defaultStartingCapital: z.number().min(1000).max(100_000_000),
    maxOpenPositions: z.number().int().min(1).max(200),
    maxDailyLoss: z.number().min(0).max(100_000_000),
    futuresMarginPct: z.number().min(1).max(100),
    killSwitchActive: z.boolean(),
  });

  const ExecutionSettingsSchema = z.object({
    slippagePoints: z.number().min(0).max(1000),
    fillDelayMs: z.number().int().min(0).max(5000),
    squareOffTimeIst: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:mm format in IST'),
  });

  const EmailSettingsSchema = z.object({
    enabled: z.boolean(),
    recipients: z.array(z.string().email()).max(20),
    sendTimeIst: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:mm format in IST'),
  });

  const CircuitBreakerSettingsSchema = z.object({
    enabled: z.boolean(),
    maxConsecutiveLosses: z.number().int().min(1).max(50),
    maxDailyLossesEnabled: z.boolean(),
    maxDailyLosses: z.number().int().min(1).max(200),
    autoResetNextTradingDay: z.boolean(),
    overrideCooldownMinutes: z.number().int().min(0).max(240),
    maxOverridesPerDay: z.number().int().min(0).max(20),
    postOverrideLossLimit: z.number().int().min(1).max(20),
  });

  const StrategySignalBodySchema = z.object({
    strategyName: z.string().min(1).max(80).default('manual-signal'),
    token: z.string().min(1).max(32),
    exchange: ExchangeSchema,
    symbol: z.string().min(1).max(64),
    instrumentType: z.enum(['INDEX', 'EQUITY', 'FUTURES', 'OPTIONS']),
    segment: TradeSegmentSchema.optional(),
    side: z.enum(['BUY', 'SELL']),
    quantityLots: z.number().int().positive().max(10000),
    reason: z.string().max(300).default('Strategy signal'),
    referencePrice: z.number().positive().nullable().optional(),
  });

  app.get('/api/paper/summary', async (_req: Request, res: Response) => {
    try {
      res.json(await paperBroker.getFunds());
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/paper/orders', async (_req: Request, res: Response) => {
    try {
      res.json({ orders: await paperBroker.getOrders() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/paper/orders', async (req: Request, res: Response) => {
    const parsed = PlaceOrderBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid order payload', details: parsed.error.issues });
      return;
    }
    try {
      const order = await paperBroker.placeOrder(parsed.data as PlaceOrderRequest);
      if (order.status === 'REJECTED') {
        res.status(400).json({ error: order.rejectReason || 'Order rejected', order });
        return;
      }
      res.status(201).json({ order });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/paper/orders/:id', async (req: Request, res: Response) => {
    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!id || id.length > 80) {
      res.status(400).json({ error: 'Invalid order id' });
      return;
    }
    try {
      const order = await paperBroker.cancelOrder(id);
      res.json({ order });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/paper/positions', async (_req: Request, res: Response) => {
    try {
      res.json({ positions: await paperBroker.getPositions() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/paper/positions/:id/close', async (req: Request, res: Response) => {
    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!id || id.length > 80) {
      res.status(400).json({ error: 'Invalid position id' });
      return;
    }
    try {
      const order = await paperBroker.closePosition(id);
      res.json({ order });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/paper/trades', (_req: Request, res: Response) => {
    try {
      res.json({ trades: paperBroker.getTrades() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/paper/ledger', (_req: Request, res: Response) => {
    try {
      res.json({ entries: paperBroker.getLedger() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/paper/risk-events', (req: Request, res: Response) => {
    const showAll = req.query.all === '1' || req.query.all === 'true';
    const dateIst =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : formatISTDate(Date.now());
    try {
      const events = showAll
        ? paperStore.getAllRiskEvents()
        : paperStore.getRiskEventsByDate(dateIst);
      res.json({ events, dateIst: showAll ? 'ALL' : dateIst });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/paper/reset', async (req: Request, res: Response) => {
    const parsed = z.object({ startingCapital: z.number().min(1000).max(100_000_000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Starting capital must be between ₹1,000 and ₹10,00,00,000' });
      return;
    }
    try {
      const result = paperBroker.resetAccount(parsed.data.startingCapital);
      const summary = await paperBroker.getFunds();
      res.json({ ...result, summary });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/paper/kill-switch', async (_req: Request, res: Response) => {
    try {
      const result = await paperBroker.activateKillSwitch();
      res.json({ ...result, summary: await paperBroker.getFunds() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/paper/kill-switch/reset', async (_req: Request, res: Response) => {
    try {
      paperBroker.resetKillSwitch();
      res.json({ summary: await paperBroker.getFunds() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/paper/settings', (_req: Request, res: Response) => {
    try {
      res.json(paperStore.getAllSettings());
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/paper/charges/history', (_req: Request, res: Response) => {
    try {
      res.json({
        versions: paperStore.listChargeVersions(),
        history: paperStore.listChargeChangeHistory(),
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.put('/api/paper/settings/charges', (req: Request, res: Response) => {
    const body = req.body ?? {};
    const changedBy =
      typeof body.changedBy === 'string' && body.changedBy.trim().length > 0
        ? body.changedBy.trim().slice(0, 60)
        : 'User';
    const effectiveFromUtc =
      typeof body.effectiveFromUtc === 'number' && Number.isFinite(body.effectiveFromUtc)
        ? body.effectiveFromUtc
        : undefined;
    const configCandidate = body.charges ?? body;
    const parsed = ChargeConfigSchema.safeParse(configCandidate);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid charge configuration', details: parsed.error.issues });
      return;
    }
    try {
      paperStore.saveChargeConfig(
        parsed.data as ChargeConfig,
        changedBy,
        effectiveFromUtc
      );
      const latest = paperStore.getLatestChargeVersionInfo();
      res.json({
        charges: latest.config,
        chargeVersion: latest.version,
        chargeEffectiveFromUtc: latest.effectiveFromUtc,
        versions: paperStore.listChargeVersions(),
        history: paperStore.listChargeChangeHistory(),
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.put('/api/paper/settings/circuit-breaker', (req: Request, res: Response) => {
    const parsed = CircuitBreakerSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid circuit breaker settings', details: parsed.error.issues });
      return;
    }
    try {
      const saved = paperStore.saveCircuitBreakerSettings(parsed.data);
      res.json({ circuitBreaker: saved });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/paper/circuit-breaker', (_req: Request, res: Response) => {
    try {
      const state = paperBroker.syncCircuitBreakerDay();
      const settings = paperStore.getCircuitBreakerSettings();
      res.json({ state, settings });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/paper/circuit-breaker/override', async (req: Request, res: Response) => {
    const parsed = z
      .object({
        acknowledged: z.boolean(),
        phrase: z.string(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid override request payload', details: parsed.error.issues });
      return;
    }
    try {
      const state = paperBroker.overrideCircuitBreaker(parsed.data);
      const summary = await paperBroker.getFunds();
      res.json({ state, summary });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/paper/auto-trading', (_req: Request, res: Response) => {
    try {
      res.json({ enabled: paperStore.getAutoTradingEnabled() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.put('/api/paper/auto-trading', async (req: Request, res: Response) => {
    const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'enabled must be a boolean' });
      return;
    }
    try {
      const enabled = paperStore.saveAutoTradingEnabled(parsed.data.enabled);
      const summary = await paperBroker.getFunds();
      res.json({ enabled, summary });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/paper/signals', (_req: Request, res: Response) => {
    try {
      res.json({ signals: paperStore.getStrategySignals() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/paper/signals', async (req: Request, res: Response) => {
    const parsed = StrategySignalBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid signal payload', details: parsed.error.issues });
      return;
    }
    try {
      const result = await paperBroker.recordStrategySignal(parsed.data);
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/paper/settings/risk', (req: Request, res: Response) => {
    const parsed = RiskSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid risk settings', details: parsed.error.issues });
      return;
    }
    res.json({ risk: paperStore.saveRiskSettings(parsed.data) });
  });

  app.put('/api/paper/settings/execution', (req: Request, res: Response) => {
    const parsed = ExecutionSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid execution settings', details: parsed.error.issues });
      return;
    }
    res.json({ execution: paperStore.saveExecutionSettings(parsed.data) });
  });

  app.put('/api/paper/settings/email', (req: Request, res: Response) => {
    const parsed = EmailSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid email settings', details: parsed.error.issues });
      return;
    }
    const saved = paperStore.saveEmailSettings(parsed.data);
    reportService.reschedule();
    res.json({ email: saved });
  });

  // --- Daily PDF Reports & Email API ---
  const ReportDateParamSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

  app.get('/api/reports', (_req: Request, res: Response) => {
    try {
      res.json(reportService.getStatus());
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/reports/generate', async (req: Request, res: Response) => {
    const rawDate = typeof req.body?.dateIst === 'string' ? req.body.dateIst : formatISTDate(Date.now());
    const dateParsed = ReportDateParamSchema.safeParse(rawDate);
    if (!dateParsed.success) {
      res.status(400).json({ error: 'Invalid dateIst (expected YYYY-MM-DD)' });
      return;
    }
    try {
      const { entry } = await reportService.generateReport(dateParsed.data, 'manual');
      res.status(201).json({ report: entry });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/reports/:date/regenerate', async (req: Request, res: Response) => {
    const parsed = ReportDateParamSchema.safeParse(req.params.date);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid date (expected YYYY-MM-DD)' });
      return;
    }
    try {
      const { entry } = await reportService.generateReport(parsed.data, 'manual');
      res.json({ report: entry });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/reports/:date/resend', async (req: Request, res: Response) => {
    const parsed = ReportDateParamSchema.safeParse(req.params.date);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid date (expected YYYY-MM-DD)' });
      return;
    }
    try {
      const result = await reportService.sendReport(parsed.data, 'manual');
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    }
  });

  app.get('/api/reports/:date/download', (req: Request, res: Response) => {
    const parsed = ReportDateParamSchema.safeParse(req.params.date);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid date (expected YYYY-MM-DD)' });
      return;
    }
    const fileName = `AlgoQuant-Daily-Report-${parsed.data}.pdf`;
    if (!/^AlgoQuant-Daily-Report-\d{4}-\d{2}-\d{2}\.pdf$/.test(fileName)) {
      res.status(400).json({ error: 'Invalid report filename' });
      return;
    }
    const resolvedDir = path.resolve(paths.reportsDir);
    const resolvedFile = path.resolve(resolvedDir, fileName);
    if (!resolvedFile.startsWith(resolvedDir + path.sep)) {
      res.status(400).json({ error: 'Invalid report path' });
      return;
    }
    if (!fs.existsSync(resolvedFile)) {
      res.status(404).json({ error: `PDF report not found for ${parsed.data}` });
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.sendFile(resolvedFile);
  });

  app.post('/api/reports/test-email', async (req: Request, res: Response) => {
    const parsed = z.object({ recipients: z.array(z.string().email()).max(20).optional() }).safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid recipient email list' });
      return;
    }
    try {
      const result = await reportService.sendTestEmail(parsed.data.recipients);
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    }
  });

  // --- Frontend serving ---
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = getServerPort();
  server.listen(port, '0.0.0.0', () => {
    logger.info('server', `NSE Market Data Desk listening on http://localhost:${port}`);
  });

  const gracefulShutdown = () => {
    clearInterval(squareOffTimer);
    reportService.stop();
    paperStore.close();
    marketService.shutdown();
    wss.close();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', gracefulShutdown);
  process.on('SIGTERM', gracefulShutdown);
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
