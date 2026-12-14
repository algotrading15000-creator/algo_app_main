import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { PaperStore } from '../server/db/paperStore.ts';
import { PaperBroker } from '../server/paper/paperBroker.ts';
import { buildDailyReportEmailHtml } from '../server/reports/emailService.ts';
import { generateDailyPdfReport } from '../server/reports/pdfReport.ts';
import { computeRoundTripPreview, emptySegmentRates } from '../src/shared/charges.ts';
import { istDateTimeToUtcMs } from '../src/shared/time.ts';
import type { Tick } from '../src/shared/types.ts';

const tempDirs: string[] = [];

function makeHarness(initialUtc = istDateTimeToUtcMs('2026-12-11', 10, 0)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aq-cb-test-'));
  tempDirs.push(dir);
  const sqlitePath = path.join(dir, 'paper.sqlite');
  let nowUtc = initialUtc;
  const ticks = new Map<string, Tick>();

  const buildBroker = (store: PaperStore) =>
    new PaperBroker({
      store,
      getDataSource: () => 'ANGEL',
      getHolidayDates: () => new Set(['2026-12-14']), // Monday holiday for next-trading-day test
      getLatestTick: (token, exchange) => ticks.get(`${exchange}:${token}`) ?? null,
      now: () => nowUtc,
      allowTestReferencePrice: true,
    });

  let store = new PaperStore(sqlitePath);
  let broker = buildBroker(store);
  store.saveExecutionSettings({ slippagePoints: 0, fillDelayMs: 0, squareOffTimeIst: '15:20' });

  const setTick = (token: string, exchange: 'NSE' | 'NFO', ltp: number) => {
    const tick: Tick = { token, exchange, ltp, timestampUtc: nowUtc, mode: 'LIVE' };
    ticks.set(`${exchange}:${token}`, tick);
    return tick;
  };

  const restart = () => {
    store.close();
    store = new PaperStore(sqlitePath);
    broker = buildBroker(store);
    return { store, broker };
  };

  const doRoundTrip = async (entryPrice: number, exitPrice: number, qty = 10, token = '2885') => {
    setTick(token, 'NSE', entryPrice);
    const open = await broker.placeOrder({
      token,
      exchange: 'NSE',
      symbol: 'RELIANCE',
      instrumentType: 'EQUITY',
      segment: 'EQUITY_INTRADAY',
      side: 'BUY',
      orderType: 'MARKET',
      quantityLots: qty,
      lotSize: 1,
      tickSize: 0.05,
    });
    expect(open.status).toBe('FILLED');
    setTick(token, 'NSE', exitPrice);
    const positions = await broker.getPositions();
    const pos = positions.find((p) => p.token === token)!;
    const close = await broker.closePosition(pos.id);
    expect(close.status).toBe('FILLED');
  };

  return {
    dir,
    sqlitePath,
    get store() {
      return store;
    },
    get broker() {
      return broker;
    },
    setNow: (utc: number) => {
      nowUtc = utc;
    },
    advanceMinutes: (mins: number) => {
      nowUtc += mins * 60_000;
    },
    setTick,
    restart,
    doRoundTrip,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Loss circuit breaker, override friction, auto toggle & charge versioning', () => {
  it('counts losses after all charges, treats break-even as neutral, resets streak on win, and locks at N', async () => {
    const h = makeHarness();
    // Flat Rs 20 brokerage per order -> Rs 40 round trip
    h.store.saveChargeConfig(
      {
        preset: 'FLAT_PER_ORDER',
        verified: true,
        note: 'test',
        segments: {
          EQUITY_INTRADAY: { ...emptySegmentRates(), brokerageFlatPerOrder: 20 },
          EQUITY_DELIVERY: emptySegmentRates(),
          FUTURES: emptySegmentRates(),
          OPTIONS: emptySegmentRates(),
        },
      },
      'test',
      istDateTimeToUtcMs('2026-12-11', 9, 0)
    );
    h.store.saveCircuitBreakerSettings({
      enabled: true,
      maxConsecutiveLosses: 2,
      maxDailyLossesEnabled: false,
      maxDailyLosses: 5,
      autoResetNextTradingDay: true,
      overrideCooldownMinutes: 15,
      maxOverridesPerDay: 1,
      postOverrideLossLimit: 1,
    });

    // Trade 1: gross +10, charges 40 => net -30 (LOSS #1, streak=1)
    await h.doRoundTrip(1000, 1001, 10);
    let cb = h.store.getCircuitBreakerState('2026-12-11');
    expect(cb.currentLossStreak).toBe(1);
    expect(cb.dailyLossCount).toBe(1);
    expect(cb.status).toBe('OPEN');

    // Trade 2: gross +40, charges 40 => net 0 (BREAK-EVEN: neither increments nor resets streak!)
    await h.doRoundTrip(1000, 1004, 10);
    cb = h.store.getCircuitBreakerState('2026-12-11');
    expect(cb.currentLossStreak).toBe(1);
    expect(cb.dailyLossCount).toBe(1);
    expect(cb.status).toBe('OPEN');

    // Trade 3: gross +100, charges 40 => net +60 (WIN: resets streak to 0!)
    await h.doRoundTrip(1000, 1010, 10);
    cb = h.store.getCircuitBreakerState('2026-12-11');
    expect(cb.currentLossStreak).toBe(0);
    expect(cb.dailyLossCount).toBe(1);
    expect(cb.status).toBe('OPEN');

    // Trade 4: loss #1 of new streak
    await h.doRoundTrip(1000, 995, 10);
    expect(h.store.getCircuitBreakerState('2026-12-11').currentLossStreak).toBe(1);
    expect(h.store.getCircuitBreakerState('2026-12-11').status).toBe('OPEN');

    // Trade 5: loss #2 of new streak -> LOCKED!
    await h.doRoundTrip(1000, 995, 10);
    cb = h.store.getCircuitBreakerState('2026-12-11');
    expect(cb.status).toBe('LOCKED');
    expect(cb.currentLossStreak).toBe(2);
    expect(cb.dailyLossCount).toBe(3);
    expect(cb.lockedAtUtc).not.toBeNull();

    const lockEvents = h.store.getAllRiskEvents().filter((e) => e.eventType === 'LOCK');
    expect(lockEvents.length).toBe(1);
    expect(lockEvents[0].streakCount).toBe(2);
    h.store.close();
  });

  it('blocks manual and auto entries while LOCKED, but never blocks exits, reduce-only orders, cancels, or kill switch', async () => {
    const h = makeHarness();
    h.store.saveCircuitBreakerSettings({
      enabled: true,
      maxConsecutiveLosses: 1,
      maxDailyLossesEnabled: false,
      maxDailyLosses: 5,
      autoResetNextTradingDay: true,
      overrideCooldownMinutes: 15,
      maxOverridesPerDay: 1,
      postOverrideLossLimit: 1,
    });

    // Open an existing position AND a pending limit order before locking
    h.setTick('11536', 'NSE', 3000);
    await h.broker.placeOrder({
      token: '11536',
      exchange: 'NSE',
      symbol: 'TCS',
      instrumentType: 'EQUITY',
      segment: 'EQUITY_INTRADAY',
      side: 'BUY',
      orderType: 'MARKET',
      quantityLots: 4,
      lotSize: 1,
      tickSize: 0.05,
    });
    const pendingLimit = await h.broker.placeOrder({
      token: '11536',
      exchange: 'NSE',
      symbol: 'TCS',
      instrumentType: 'EQUITY',
      segment: 'EQUITY_INTRADAY',
      side: 'BUY',
      orderType: 'LIMIT',
      limitPrice: 2800,
      quantityLots: 2,
      lotSize: 1,
      tickSize: 0.05,
    });
    expect(pendingLimit.status).toBe('PENDING');

    // Trigger LOCK via a losing round trip on RELIANCE
    await h.doRoundTrip(1000, 990, 5, '2885');
    expect(h.store.getCircuitBreakerState('2026-12-11').status).toBe('LOCKED');

    // New manual entry is BLOCKED
    const blockedManual = await h.broker.placeOrder({
      token: '2885',
      exchange: 'NSE',
      symbol: 'RELIANCE',
      instrumentType: 'EQUITY',
      segment: 'EQUITY_INTRADAY',
      side: 'BUY',
      orderType: 'MARKET',
      quantityLots: 1,
      lotSize: 1,
      tickSize: 0.05,
      origin: 'MANUAL',
    });
    expect(blockedManual.status).toBe('REJECTED');
    expect(blockedManual.rejectReason).toMatch(/LOCKED/i);

    // Auto trading signal is BLOCKED when ON and LOCKED
    h.store.saveAutoTradingEnabled(true);
    const sig = await h.broker.recordStrategySignal({
      strategyName: 'test-strat',
      token: '2885',
      exchange: 'NSE',
      symbol: 'RELIANCE',
      instrumentType: 'EQUITY',
      segment: 'EQUITY_INTRADAY',
      side: 'BUY',
      quantityLots: 1,
      reason: 'Breakout test',
    });
    expect(sig.status).toBe('BLOCKED_LOCKED');

    // Cancelling a pending order STILL WORKS while LOCKED
    const cancelled = await h.broker.cancelOrder(pendingLimit.id);
    expect(cancelled.status).toBe('CANCELLED');

    // Reduce-only partial exit STILL WORKS while LOCKED
    const partialExit = await h.broker.placeOrder({
      token: '11536',
      exchange: 'NSE',
      symbol: 'TCS',
      instrumentType: 'EQUITY',
      segment: 'EQUITY_INTRADAY',
      side: 'SELL',
      orderType: 'MARKET',
      quantityLots: 2,
      lotSize: 1,
      tickSize: 0.05,
      reduceOnly: true,
    });
    expect(partialExit.status).toBe('FILLED');

    // Closing remaining position STILL WORKS while LOCKED
    const remaining = await h.broker.getPositions();
    expect(remaining.length).toBe(1);
    const closed = await h.broker.closePosition(remaining[0].id);
    expect(closed.status).toBe('FILLED');

    // Kill switch STILL WORKS while LOCKED
    const ks = await h.broker.activateKillSwitch();
    expect(ks.closedPositions).toBe(0);
    h.store.close();
  });

  it('enforces cooldown, checkbox, exact phrase, daily override limit, and post-override re-lock', async () => {
    const h = makeHarness();
    h.store.saveCircuitBreakerSettings({
      enabled: true,
      maxConsecutiveLosses: 1,
      maxDailyLossesEnabled: false,
      maxDailyLosses: 5,
      autoResetNextTradingDay: true,
      overrideCooldownMinutes: 15,
      maxOverridesPerDay: 1,
      postOverrideLossLimit: 1,
    });

    await h.doRoundTrip(1000, 990, 5);
    expect(h.store.getCircuitBreakerState('2026-12-11').status).toBe('LOCKED');

    // 1. Fails during cooldown
    expect(() =>
      h.broker.overrideCircuitBreaker({ acknowledged: true, phrase: 'I ACCEPT MY RISK' })
    ).toThrow(/Cooldown active/i);

    // Advance 15 minutes
    h.advanceMinutes(15);

    // 2. Fails without checkbox
    expect(() =>
      h.broker.overrideCircuitBreaker({ acknowledged: false, phrase: 'I ACCEPT MY RISK' })
    ).toThrow(/overriding my own rule/i);

    // 3. Fails with wrong or lowercase phrase
    expect(() =>
      h.broker.overrideCircuitBreaker({ acknowledged: true, phrase: 'i accept my risk' })
    ).toThrow(/I ACCEPT MY RISK/);

    // 4. Succeeds when all 3 conditions met
    const unlocked = h.broker.overrideCircuitBreaker({
      acknowledged: true,
      phrase: 'I ACCEPT MY RISK',
    });
    expect(unlocked.status).toBe('OPEN');
    expect(unlocked.overridesUsedToday).toBe(1);
    expect(unlocked.overrideActive).toBe(true);

    // 5. One more loss after override re-locks immediately
    await h.doRoundTrip(1000, 990, 5);
    expect(h.store.getCircuitBreakerState('2026-12-11').status).toBe('LOCKED');

    // 6. Second override blocked by daily limit
    h.advanceMinutes(20);
    expect(() =>
      h.broker.overrideCircuitBreaker({ acknowledged: true, phrase: 'I ACCEPT MY RISK' })
    ).toThrow(/Daily override limit/i);

    const types = h.store.getAllRiskEvents().map((e) => e.eventType);
    expect(types).toContain('LOCK');
    expect(types).toContain('OVERRIDE');
    h.store.close();
  });

  it('persists LOCK across SQLite restart and auto-resets at next trading day open (skipping weekends & holidays)', async () => {
    const h = makeHarness(istDateTimeToUtcMs('2026-12-11', 10, 0)); // Friday Dec 11
    h.store.saveCircuitBreakerSettings({
      enabled: true,
      maxConsecutiveLosses: 1,
      maxDailyLossesEnabled: false,
      maxDailyLosses: 5,
      autoResetNextTradingDay: true,
      overrideCooldownMinutes: 15,
      maxOverridesPerDay: 1,
      postOverrideLossLimit: 1,
    });

    await h.doRoundTrip(1000, 990, 5);
    expect(h.store.getCircuitBreakerState('2026-12-11').status).toBe('LOCKED');

    // Simulate app restart on same trading day -> still LOCKED
    h.restart();
    expect(h.broker.syncCircuitBreakerDay().status).toBe('LOCKED');

    // Move to Monday Dec 14 (configured as a holiday!) -> still LOCKED
    h.setNow(istDateTimeToUtcMs('2026-12-14', 10, 0));
    expect(h.broker.syncCircuitBreakerDay().status).toBe('LOCKED');

    // Move to Tuesday Dec 15 (next actual trading day!) -> auto-unlocked!
    h.setNow(istDateTimeToUtcMs('2026-12-15', 9, 16));
    const after = h.broker.syncCircuitBreakerDay();
    expect(after.status).toBe('OPEN');
    expect(after.currentLossStreak).toBe(0);
    expect(after.dailyLossCount).toBe(0);
    expect(after.overridesUsedToday).toBe(0);

    const autoUnlocks = h.store.getAllRiskEvents().filter((e) => e.eventType === 'AUTO_UNLOCK');
    expect(autoUnlocks.length).toBe(1);
    h.store.close();
  });

  it('versions charge rates so edits affect only later trades and records change history', async () => {
    const h = makeHarness(istDateTimeToUtcMs('2026-12-11', 10, 0));
    h.store.saveChargeConfig(
      {
        preset: 'FLAT_PER_ORDER',
        verified: true,
        note: 'v2',
        segments: {
          EQUITY_INTRADAY: { ...emptySegmentRates(), brokerageFlatPerOrder: 10 },
          EQUITY_DELIVERY: emptySegmentRates(),
          FUTURES: emptySegmentRates(),
          OPTIONS: emptySegmentRates(),
        },
      },
      'Alice',
      istDateTimeToUtcMs('2026-12-11', 9, 30)
    );
    const vOld = h.store.getLatestChargeVersionInfo();

    await h.doRoundTrip(1000, 1010, 1);
    const tradesBefore = h.broker.getTrades();
    expect(tradesBefore.length).toBe(2);
    expect(tradesBefore.every((t) => t.brokerage === 10)).toBe(true);

    // Advance time and update brokerage to Rs 50
    h.advanceMinutes(10);
    h.store.saveChargeConfig(
      {
        preset: 'FLAT_PER_ORDER',
        verified: true,
        note: 'v3',
        segments: {
          EQUITY_INTRADAY: { ...emptySegmentRates(), brokerageFlatPerOrder: 50 },
          EQUITY_DELIVERY: emptySegmentRates(),
          FUTURES: emptySegmentRates(),
          OPTIONS: emptySegmentRates(),
        },
      },
      'Bob',
      istDateTimeToUtcMs('2026-12-11', 10, 10)
    );
    const vNew = h.store.getLatestChargeVersionInfo();

    // Execute new trade after rate change
    await h.doRoundTrip(1000, 1010, 1);
    const allTrades = h.broker.getTrades();
    const oldTradesAfter = allTrades.filter((t) => t.chargeVersion === vOld.version);
    const newTradesAfter = allTrades.filter((t) => t.chargeVersion === vNew.version);

    expect(oldTradesAfter.length).toBe(2);
    expect(oldTradesAfter.every((t) => t.brokerage === 10)).toBe(true); // NEVER recalculated!
    expect(newTradesAfter.length).toBe(2);
    expect(newTradesAfter.every((t) => t.brokerage === 50)).toBe(true);

    // History records who, oldValue, newValue
    const history = h.store.listChargeChangeHistory();
    const brkDiff = history.find(
      (entry) =>
        entry.segment === 'EQUITY_INTRADAY' &&
        entry.field === 'brokerageFlatPerOrder' &&
        entry.changedBy === 'Bob'
    );
    expect(brkDiff).toBeDefined();
    expect(brkDiff?.oldValue).toBe('10');
    expect(brkDiff?.newValue).toBe('50');

    // Live round-trip preview helper matches
    const preview = computeRoundTripPreview({
      config: vNew.config,
      segment: 'EQUITY_INTRADAY',
      buyPrice: 1000,
      sellPrice: 1010,
      quantityUnits: 1,
    });
    expect(preview.totalCharges).toBe(100);
    expect(preview.grossPnl).toBe(10);
    expect(preview.netPnl).toBe(-90);
    h.store.close();
  });

  it('defaults Auto trading to OFF, records signals without placing orders, and persists across restart', async () => {
    const h = makeHarness();
    expect(h.store.getAutoTradingEnabled()).toBe(false);

    h.setTick('2885', 'NSE', 1000);
    const sigOff = await h.broker.recordStrategySignal({
      strategyName: 'orb-demo',
      token: '2885',
      exchange: 'NSE',
      symbol: 'RELIANCE',
      instrumentType: 'EQUITY',
      segment: 'EQUITY_INTRADAY',
      side: 'BUY',
      quantityLots: 1,
      reason: 'Opening range breakout',
    });
    expect(sigOff.status).toBe('RECORDED_AUTO_OFF');
    expect(sigOff.orderId).toBeNull();
    expect((await h.broker.getOrders()).length).toBe(0);

    // Manual orders still allowed while Auto trading is OFF
    const manual = await h.broker.placeOrder({
      token: '2885',
      exchange: 'NSE',
      symbol: 'RELIANCE',
      instrumentType: 'EQUITY',
      segment: 'EQUITY_INTRADAY',
      side: 'BUY',
      orderType: 'MARKET',
      quantityLots: 1,
      lotSize: 1,
      tickSize: 0.05,
      origin: 'MANUAL',
    });
    expect(manual.status).toBe('FILLED');

    // Turn ON and restart -> persists!
    h.store.saveAutoTradingEnabled(true);
    h.restart();
    expect(h.store.getAutoTradingEnabled()).toBe(true);
    h.store.close();
  });

  it('includes Risk events section and flags override days in both PDF and email HTML', async () => {
    const h = makeHarness();
    const acct = h.store.getActiveAccount();
    const lockEvent = h.store.recordRiskEvent({
      accountId: acct.id,
      dateIst: '2026-12-11',
      eventType: 'LOCK',
      message: 'Locked after 2 consecutive losing trades',
      pnlAtEvent: -2500,
      streakCount: 2,
    });
    const ovEvent = h.store.recordRiskEvent({
      accountId: acct.id,
      dateIst: '2026-12-11',
      eventType: 'OVERRIDE',
      message: 'Manual override accepted with phrase "I ACCEPT MY RISK"',
      pnlAtEvent: -2500,
      streakCount: 2,
    });
    const events = [lockEvent, ovEvent];

    const html = buildDailyReportEmailHtml({
      dateIst: '2026-12-11',
      dayPnl: -2500,
      dayPnlPct: -2.5,
      tradeCount: 2,
      winRatePct: 0,
      closingEquity: 97500,
      riskEvents: events,
      hasOverride: true,
    });
    expect(html).toContain('Risk events');
    expect(html).toContain('RISK OVERRIDE DAY');
    expect(html).toContain('OVERRIDE');
    expect(html).toContain('LOCK');

    const summary = await h.broker.getFunds();
    const { filePath } = await generateDailyPdfReport(
      {
        dateIst: '2026-12-11',
        generatedAtUtc: istDateTimeToUtcMs('2026-12-11', 15, 45),
        summary,
        dayStartingEquity: 100000,
        closingEquity: 97500,
        dayPnl: -2500,
        dayPnlPct: -2.5,
        dayRealizedPnl: -2500,
        dayUnrealizedPnl: 0,
        dayCharges: 80,
        trades: [],
        openPositions: [],
        riskEvents: events,
        overrideCount: 1,
        hasOverride: true,
        equitySnapshots: [],
        feedHealth: {
          dataSource: 'ANGEL',
          wsConnected: true,
          lastTickUtc: null,
          gapCount: 0,
          statusMessage: 'OK',
        },
      },
      path.join(h.dir, 'reports')
    );
    expect(fs.existsSync(filePath)).toBe(true);
    expect(fs.statSync(filePath).size).toBeGreaterThan(1000);
    h.store.close();
  });
});
