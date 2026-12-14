import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeBadgeStatus } from '../src/shared/feedBadge.ts';
import { isMarketOpenIST, istDateTimeToUtcMs } from '../src/shared/time.ts';
import { getConfiguredDataSource } from '../server/config.ts';
import { MarketService } from '../server/marketService.ts';
import type { MarketDataRepository } from '../server/db/repository.ts';
import type { MarketDataProvider } from '../server/providers/types.ts';
import type { Candle, Instrument, Tick } from '../src/shared/types.ts';

function createInMemoryRepo(seedCandles: Candle[] = []): MarketDataRepository & {
  candles: Candle[];
  instruments: Instrument[];
} {
  const instruments: Instrument[] = [];
  const candles: Candle[] = [...seedCandles];
  const meta = new Map<string, string>();
  const drawings: ReturnType<MarketDataRepository['getDrawings']> = [];
  const strategyPrefs = new Map<
    string,
    { id: string; enabled: boolean; showOverlays: boolean; updatedAtUtc: number }
  >();

  return {
    instruments,
    candles,
    upsertInstruments(items) {
      instruments.push(...items);
      return items.length;
    },
    searchInstruments() {
      return instruments;
    },
    getInstrumentCount() {
      return instruments.length;
    },
    getInstrumentByToken(token, exchange) {
      return instruments.find((i) => i.token === token && i.exchange === exchange) ?? null;
    },
    upsertCandles(items) {
      candles.push(...items);
      return items.length;
    },
    getCandles(params) {
      return candles.filter(
        (c) =>
          c.token === params.token &&
          c.exchange === params.exchange &&
          c.timeframe === params.timeframe &&
          (params.fromUtc === undefined || c.timestampUtc >= params.fromUtc) &&
          (params.toUtc === undefined || c.timestampUtc <= params.toUtc)
      );
    },
    getCandleBounds() {
      return { minTs: null, maxTs: null, count: 0 };
    },
    getMeta(key) {
      return meta.get(key) ?? null;
    },
    setMeta(key, value) {
      meta.set(key, value);
    },
    getDrawings() {
      return drawings;
    },
    replaceDrawingsForSeries(_t, _e, _tf, next) {
      return next.length;
    },
    deleteDrawing() {
      return false;
    },
    getStrategyPrefs() {
      return Array.from(strategyPrefs.values());
    },
    upsertStrategyPref(pref) {
      strategyPrefs.set(pref.id, pref);
      return pref;
    },
    close() {},
  };
}

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

describe('Angel-only data source configuration', () => {
  it('always resolves to ANGEL with no mock option', () => {
    expect(getConfiguredDataSource()).toEqual({ source: 'ANGEL', raw: 'ANGEL', error: null });
  });
});

describe('Strict Angel mode: login failure never produces fake data', () => {
  it('fails loudly with exact error, zero instruments, zero candles, zero ticks', async () => {
    process.env.ANGEL_API_KEY = 'test-key-1234';
    process.env.ANGEL_CLIENT_CODE = 'C12345';
    process.env.ANGEL_MPIN = '9876';
    process.env.ANGEL_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';

    const repo = createInMemoryRepo([
      {
        token: '99926000',
        exchange: 'NSE',
        timeframe: '5m',
        timestampUtc: istDateTimeToUtcMs('2026-12-11', 10, 0),
        open: 24000,
        high: 24050,
        low: 23980,
        close: 24020,
        volume: 100,
      },
    ]);

    const failingAngel: MarketDataProvider = {
      mode: 'LIVE',
      login: vi.fn(async () => {
        throw new Error('Invalid TOTP code (AB1050)');
      }),
      getProfile: vi.fn(async () => {
        throw new Error('should not be called');
      }),
      loadInstruments: vi.fn(async () => []),
      fetchHistoricalCandles: vi.fn(async () => {
        throw new Error('should not be called');
      }),
      connectWebSocket: vi.fn(async () => {
        throw new Error('should not be called');
      }),
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      disconnect: vi.fn(),
      getFeedStatus: () => 'error',
    };

    const service = new MarketService(repo, {
      angelProvider: failingAngel,
    });

    try {
      await service.initialize();

      const health = service.getHealthStatus();
      expect(health.dataSource).toBe('ANGEL');
      expect(health.dataMode).toBe('LIVE');
      expect(health.loginStatus).toBe('error');
      expect(health.feedStatus).toBe('error');
      expect(health.lastError).toContain('Invalid TOTP code (AB1050)');
      expect(health.badgeStatus).not.toBe('LIVE');
      expect(health.lastTickUtc).toBeNull();
      expect(service.getLatestTicks()).toHaveLength(0);
      expect(repo.instruments).toHaveLength(0);

      await expect(
        service.getCandles({
          token: '99926000',
          exchange: 'NSE',
          timeframe: '5m',
          fromUtc: istDateTimeToUtcMs('2026-12-10', 9, 15),
          toUtc: istDateTimeToUtcMs('2026-12-11', 15, 30),
        })
      ).rejects.toThrow('Invalid TOTP code (AB1050)');

      await expect(service.switchMode('LIVE')).rejects.toThrow(/only supported data source/i);

      const report = await service.runConnectionTest();
      expect(report.overallPassed).toBe(false);
      expect(report.mode).toBe('LIVE');
      const byId = Object.fromEntries(report.steps.map((s) => [s.id, s]));
      expect(byId.login.status).toBe('fail');
      expect(byId.login.error).toContain('Invalid TOTP code (AB1050)');
      expect(byId.profile.status).toBe('skipped');
      expect(byId.instrument_master.status).toBe('skipped');
      expect(byId.historical_fetch.status).toBe('skipped');
      expect(byId.websocket_connect.status).toBe('skipped');
      expect(byId.first_tick.status).toBe('skipped');
    } finally {
      service.shutdown();
    }
  });
});

describe('LIVE / MARKET CLOSED / NO FEED badge rules', () => {
  const holidays = new Set(['2026-12-25']);

  it('keeps LIVE badge OFF on weekends even with connected WS and fresh ticks', () => {
    const saturdayMidday = istDateTimeToUtcMs('2026-12-12', 11, 0, 0);
    const sundayMidday = istDateTimeToUtcMs('2026-12-13', 11, 0, 0);

    expect(isMarketOpenIST(saturdayMidday, holidays)).toBe(false);
    expect(isMarketOpenIST(sundayMidday, holidays)).toBe(false);

    expect(
      computeBadgeStatus({
        feedStatus: 'connected',
        marketOpen: isMarketOpenIST(saturdayMidday, holidays),
        lastTickUtc: saturdayMidday - 2000,
        nowUtc: saturdayMidday,
      })
    ).toBe('MARKET CLOSED');

    expect(
      computeBadgeStatus({
        feedStatus: 'connected',
        marketOpen: isMarketOpenIST(sundayMidday, holidays),
        lastTickUtc: sundayMidday - 2000,
        nowUtc: sundayMidday,
      })
    ).toBe('MARKET CLOSED');
  });

  it('keeps LIVE badge OFF on holidays, outside session hours, disconnected WS, or stale ticks (>60s)', () => {
    const holidayMidday = istDateTimeToUtcMs('2026-12-25', 11, 0, 0);
    const beforeOpen = istDateTimeToUtcMs('2026-12-14', 9, 14, 59);
    const afterClose = istDateTimeToUtcMs('2026-12-14', 15, 30, 0);
    const mondayOpen = istDateTimeToUtcMs('2026-12-14', 11, 0, 0);

    expect(
      computeBadgeStatus({
        feedStatus: 'connected',
        marketOpen: isMarketOpenIST(holidayMidday, holidays),
        lastTickUtc: holidayMidday - 1000,
        nowUtc: holidayMidday,
      })
    ).toBe('MARKET CLOSED');

    expect(
      computeBadgeStatus({
        feedStatus: 'connected',
        marketOpen: isMarketOpenIST(beforeOpen, holidays),
        lastTickUtc: beforeOpen - 1000,
        nowUtc: beforeOpen,
      })
    ).toBe('MARKET CLOSED');

    expect(
      computeBadgeStatus({
        feedStatus: 'connected',
        marketOpen: isMarketOpenIST(afterClose, holidays),
        lastTickUtc: afterClose - 1000,
        nowUtc: afterClose,
      })
    ).toBe('MARKET CLOSED');

    expect(
      computeBadgeStatus({
        feedStatus: 'connected',
        marketOpen: isMarketOpenIST(mondayOpen, holidays),
        lastTickUtc: mondayOpen - 61_000,
        nowUtc: mondayOpen,
      })
    ).toBe('NO FEED');

    expect(
      computeBadgeStatus({
        feedStatus: 'disconnected',
        marketOpen: isMarketOpenIST(mondayOpen, holidays),
        lastTickUtc: mondayOpen - 1000,
        nowUtc: mondayOpen,
      })
    ).toBe('NO FEED');

    expect(
      computeBadgeStatus({
        feedStatus: 'connected',
        marketOpen: isMarketOpenIST(mondayOpen, holidays),
        lastTickUtc: mondayOpen - 5_000,
        nowUtc: mondayOpen,
      })
    ).toBe('LIVE');
  });

  it('does not build forming candles from ticks when market is closed', async () => {
    process.env.ANGEL_API_KEY = 'test-key-1234';
    process.env.ANGEL_CLIENT_CODE = 'C12345';
    process.env.ANGEL_MPIN = '9876';
    process.env.ANGEL_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';

    const saturday = istDateTimeToUtcMs('2026-12-12', 11, 0, 0);
    const holder: { onTick: ((t: Tick) => void) | null } = { onTick: null };
    const angelStub: MarketDataProvider = {
      mode: 'LIVE',
      login: vi.fn(async () => {}),
      getProfile: vi.fn(async () => ({ clientCode: 'C12345', name: 'Tester', exchanges: ['NSE'] })),
      loadInstruments: vi.fn(async () => []),
      fetchHistoricalCandles: vi.fn(async () => ({ candles: [], chunksFetched: 0 })),
      connectWebSocket: vi.fn(async (handlers) => {
        holder.onTick = handlers.onTick;
        handlers.onStatusChange('connected', null);
      }),
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      disconnect: vi.fn(),
      getFeedStatus: () => 'connected',
    };

    const repo = createInMemoryRepo();
    const service = new MarketService(repo, {
      angelProvider: angelStub,
      now: () => saturday,
    });

    try {
      await service.initialize();
      const formingEvents: unknown[] = [];
      service.on('forming_candle', (c) => formingEvents.push(c));

      holder.onTick?.({
        token: '99926000',
        exchange: 'NSE',
        ltp: 24500,
        timestampUtc: saturday - 1000,
        mode: 'LIVE',
      });

      expect(service.getFormingCandles()).toHaveLength(0);
      expect(formingEvents).toHaveLength(0);
      expect(service.getHealthStatus().badgeStatus).toBe('MARKET CLOSED');
    } finally {
      service.shutdown();
    }
  });
});
