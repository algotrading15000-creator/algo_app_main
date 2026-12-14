import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { PaperStore } from '../server/db/paperStore.ts';
import { PaperBroker } from '../server/paper/paperBroker.ts';
import { istDateTimeToUtcMs } from '../src/shared/time.ts';
import type { DataSource, Tick } from '../src/shared/types.ts';
import { emptySegmentRates } from '../src/shared/charges.ts';

const tempDirs: string[] = [];

function createTestHarness(opts?: {
  initialUtc?: number;
  dataSource?: DataSource;
  holidayDates?: Set<string>;
}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aq-paper-test-'));
  tempDirs.push(dir);
  const sqlitePath = path.join(dir, 'paper.sqlite');
  const store = new PaperStore(sqlitePath);
  let nowUtc = opts?.initialUtc ?? istDateTimeToUtcMs('2026-12-11', 10, 0); // Friday 10:00 AM IST
  const dataSource: DataSource = opts?.dataSource ?? 'ANGEL';
  const ticks = new Map<string, Tick>();

  const broker = new PaperBroker({
    store,
    getDataSource: () => dataSource,
    getHolidayDates: () => opts?.holidayDates ?? new Set<string>(),
    getLatestTick: (token, exchange) => ticks.get(`${exchange}:${token}`) ?? null,
    now: () => nowUtc,
    allowTestReferencePrice: true,
  });

  const setTick = (token: string, exchange: 'NSE' | 'NFO', ltp: number, mode: 'LIVE' = 'LIVE') => {
    const tick: Tick = {
      token,
      exchange,
      ltp,
      timestampUtc: nowUtc,
      mode,
    };
    ticks.set(`${exchange}:${token}`, tick);
    return tick;
  };

  return {
    store,
    broker,
    setNow: (utc: number) => {
      nowUtc = utc;
    },
    setTick,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('PaperBroker & Ledger Reconciliation', () => {
  it('reconciles ledger equity = startingCapital + netRealizedPnl + unrealizedPnl', async () => {
    const { store, broker, setTick } = createTestHarness();
    store.saveExecutionSettings({ slippagePoints: 0, fillDelayMs: 0, squareOffTimeIst: '15:20' });
    store.saveChargeConfig({
      preset: 'FLAT_PER_ORDER',
      verified: true,
      note: 'test',
      segments: {
        EQUITY_INTRADAY: {
          ...emptySegmentRates(),
          brokerageFlatPerOrder: 20,
          gstPct: 18,
        },
        EQUITY_DELIVERY: emptySegmentRates(),
        FUTURES: emptySegmentRates(),
        OPTIONS: emptySegmentRates(),
      },
    }, 'test', istDateTimeToUtcMs('2026-12-11', 9, 0));

    setTick('2885', 'NSE', 1000);
    const buy = await broker.placeOrder({
      token: '2885',
      exchange: 'NSE',
      symbol: 'RELIANCE',
      instrumentType: 'EQUITY',
      segment: 'EQUITY_INTRADAY',
      side: 'BUY',
      orderType: 'MARKET',
      quantityLots: 10,
      lotSize: 1,
      tickSize: 0.05,
    });
    expect(buy.status).toBe('FILLED');

    // Price moves up by 50 -> unrealized P&L = +500
    setTick('2885', 'NSE', 1050);
    const mid = await broker.getFunds();
    expect(mid.unrealizedPnl).toBe(500);
    expect(mid.ledgerBalanced).toBe(true);
    expect(mid.equity).toBeCloseTo(mid.startingCapital + mid.realizedPnl + mid.unrealizedPnl, 2);

    // Close position at 1050 -> gross P&L = 500, charges = 23.60 * 2 = 47.20
    const positions = await broker.getPositions();
    await broker.closePosition(positions[0].id);

    const end = await broker.getFunds();
    expect(end.ledgerBalanced).toBe(true);
    expect(end.chargesPaid).toBeCloseTo(47.2, 2);
    expect(end.realizedPnl).toBeCloseTo(500 - 47.2, 2);
    expect(end.equity).toBeCloseTo(100000 + 500 - 47.2, 2);
    store.close();
  });

  it('rejects orders when NSE market is closed (weekend or after 3:30 PM IST)', async () => {
    const { store, broker, setTick } = createTestHarness({
      initialUtc: istDateTimeToUtcMs('2026-12-12', 11, 0), // Saturday
    });
    setTick('2885', 'NSE', 1000);
    const order = await broker.placeOrder({
      token: '2885',
      exchange: 'NSE',
      symbol: 'RELIANCE',
      instrumentType: 'EQUITY',
      side: 'BUY',
      orderType: 'MARKET',
      quantityLots: 1,
    });
    expect(order.status).toBe('REJECTED');
    expect(order.rejectReason?.toLowerCase()).toContain('market closed');
    store.close();
  });

  it('blocks selling options to open, allows buying options to open and selling to close', async () => {
    const { store, broker, setTick } = createTestHarness();
    setTick('50001', 'NFO', 120);

    const shortOpen = await broker.placeOrder({
      token: '50001',
      exchange: 'NFO',
      symbol: 'NIFTY25000CE',
      instrumentType: 'OPTIONS',
      segment: 'OPTIONS',
      side: 'SELL',
      orderType: 'MARKET',
      quantityLots: 1,
      lotSize: 25,
    });
    expect(shortOpen.status).toBe('REJECTED');
    expect(shortOpen.rejectReason?.toLowerCase()).toContain('option');

    const buyOpen = await broker.placeOrder({
      token: '50001',
      exchange: 'NFO',
      symbol: 'NIFTY25000CE',
      instrumentType: 'OPTIONS',
      segment: 'OPTIONS',
      side: 'BUY',
      orderType: 'MARKET',
      quantityLots: 1,
      lotSize: 25,
    });
    expect(buyOpen.status).toBe('FILLED');

    const sellClose = await broker.placeOrder({
      token: '50001',
      exchange: 'NFO',
      symbol: 'NIFTY25000CE',
      instrumentType: 'OPTIONS',
      segment: 'OPTIONS',
      side: 'SELL',
      orderType: 'MARKET',
      quantityLots: 1,
      lotSize: 25,
    });
    expect(sellClose.status).toBe('FILLED');
    expect((await broker.getPositions()).length).toBe(0);
    store.close();
  });

  it('refuses to fill MARKET orders when no live price exists and allowTestReferencePrice is false', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aq-paper-noprice-'));
    tempDirs.push(dir);
    const store = new PaperStore(path.join(dir, 'paper.sqlite'));
    const broker = new PaperBroker({
      store,
      getDataSource: () => 'ANGEL',
      getHolidayDates: () => new Set<string>(),
      getLatestTick: () => null,
      now: () => istDateTimeToUtcMs('2026-12-11', 10, 0),
    });
    const order = await broker.placeOrder({
      token: '2885',
      exchange: 'NSE',
      symbol: 'RELIANCE',
      instrumentType: 'EQUITY',
      side: 'BUY',
      orderType: 'MARKET',
      quantityLots: 1,
      referencePrice: 1000,
    });
    expect(order.status).toBe('REJECTED');
    store.close();
  });

  it('triggers LIMIT, STOP_LOSS, and Kill Switch cleanly', async () => {
    const { store, broker, setTick } = createTestHarness();
    store.saveExecutionSettings({ slippagePoints: 0, fillDelayMs: 0, squareOffTimeIst: '15:20' });

    setTick('2885', 'NSE', 1000);
    const limitOrder = await broker.placeOrder({
      token: '2885',
      exchange: 'NSE',
      symbol: 'RELIANCE',
      instrumentType: 'EQUITY',
      side: 'BUY',
      orderType: 'LIMIT',
      quantityLots: 1,
      limitPrice: 990,
      tickSize: 0.05,
    });
    expect(limitOrder.status).toBe('PENDING');

    // Trades through 990 -> fills
    const tickLow = setTick('2885', 'NSE', 988);
    await broker.onTick(tickLow);
    const ordersAfter = await broker.getOrders();
    expect(ordersAfter.find((o) => o.id === limitOrder.id)?.status).toBe('FILLED');

    // Pending stop-loss cancelled by kill switch while open position closed
    const slOrder = await broker.placeOrder({
      token: '2885',
      exchange: 'NSE',
      symbol: 'RELIANCE',
      instrumentType: 'EQUITY',
      side: 'SELL',
      orderType: 'STOP_LOSS',
      quantityLots: 1,
      triggerPrice: 970,
      tickSize: 0.05,
    });
    expect(slOrder.status).toBe('PENDING');

    const killed = await broker.activateKillSwitch();
    expect(killed.cancelledOrders).toBe(1);
    expect(killed.closedPositions).toBe(1);
    expect((await broker.getFunds()).killSwitchActive).toBe(true);
    expect((await broker.getPositions()).length).toBe(0);
    store.close();
  });

  it('auto squares off intraday positions at configured square-off time IST', async () => {
    const { store, broker, setTick, setNow } = createTestHarness({
      initialUtc: istDateTimeToUtcMs('2026-12-11', 14, 0),
    });
    store.saveExecutionSettings({ slippagePoints: 0, fillDelayMs: 0, squareOffTimeIst: '15:20' });
    setTick('2885', 'NSE', 1000);

    await broker.placeOrder({
      token: '2885',
      exchange: 'NSE',
      symbol: 'RELIANCE',
      instrumentType: 'EQUITY',
      segment: 'EQUITY_INTRADAY',
      side: 'BUY',
      orderType: 'MARKET',
      quantityLots: 2,
    });
    expect((await broker.getPositions()).length).toBe(1);

    setNow(istDateTimeToUtcMs('2026-12-11', 15, 20));
    const closedCount = await broker.checkAutoSquareOff();
    expect(closedCount).toBe(1);
    expect((await broker.getPositions()).length).toBe(0);
    store.close();
  });
});
