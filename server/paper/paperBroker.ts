import type { Broker } from '../../src/shared/broker.ts';
import type {
  AccountSummary,
  CircuitBreakerState,
  LedgerEntry,
  LedgerEntryType,
  OrderRecord,
  OrderSide,
  OverrideRequest,
  PlaceOrderRequest,
  PositionRecord,
  StrategySignalRecord,
  TradeRecord,
  TradeSegment,
} from '../../src/shared/paperTypes.ts';
import type { DataSource, Instrument, Tick } from '../../src/shared/types.ts';
import { calculateTradeCharges } from '../../src/shared/charges.ts';
import {
  formatISTDate,
  getISTParts,
  isMarketOpenIST,
  isTradingDayIST,
} from '../../src/shared/time.ts';
import { formatClockString12h, formatDateTimeIST, formatINR } from '../../src/shared/format.ts';
import { PaperStore } from '../db/paperStore.ts';
import { logger } from '../logger.ts';

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function isMultipleOfTick(price: number, tickSize: number): boolean {
  if (!Number.isFinite(price) || price <= 0) return false;
  if (!Number.isFinite(tickSize) || tickSize <= 0) return true;
  const steps = price / tickSize;
  return Math.abs(steps - Math.round(steps)) < 1e-4;
}

function inferSegment(req: PlaceOrderRequest): TradeSegment {
  if (req.segment) return req.segment;
  if (req.instrumentType === 'FUTURES') return 'FUTURES';
  if (req.instrumentType === 'OPTIONS') return 'OPTIONS';
  return 'EQUITY_INTRADAY';
}

function parseClockMinutes(hhmm: string): number {
  const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return 15 * 60 + 20;
  return Number(m[1]) * 60 + Number(m[2]);
}

export interface PaperBrokerOptions {
  store: PaperStore;
  getDataSource: () => DataSource;
  getHolidayDates: () => Set<string>;
  getInstrument?: (token: string, exchange: 'NSE' | 'NFO') => Instrument | null;
  getLatestTick?: (token: string, exchange: 'NSE' | 'NFO') => Tick | null;
  now?: () => number;
  /** Strictly for isolated unit tests when no live WebSocket feed is running. Always false in production. */
  allowTestReferencePrice?: boolean;
}

export class PaperBroker implements Broker {
  private readonly store: PaperStore;
  private readonly getDataSource: () => DataSource;
  private readonly getHolidayDates: () => Set<string>;
  private readonly getInstrument?: (token: string, exchange: 'NSE' | 'NFO') => Instrument | null;
  private readonly getLatestTick?: (token: string, exchange: 'NSE' | 'NFO') => Tick | null;
  private readonly nowFn: () => number;
  private readonly allowTestReferencePrice: boolean;

  private lastPrices = new Map<string, number>();
  private lastSquareOffDate: string | null = null;
  private lastSnapshotTs = 0;

  constructor(options: PaperBrokerOptions) {
    this.store = options.store;
    this.getDataSource = options.getDataSource;
    this.getHolidayDates = options.getHolidayDates;
    this.getInstrument = options.getInstrument;
    this.getLatestTick = options.getLatestTick;
    this.nowFn = options.now ?? (() => Date.now());
    this.allowTestReferencePrice = options.allowTestReferencePrice ?? false;
    this.store.getActiveAccount(this.nowFn());
  }

  private priceKey(exchange: string, token: string): string {
    return `${exchange}:${token}`;
  }

  private getCurrentPrice(token: string, exchange: 'NSE' | 'NFO'): number | null {
    const tick = this.getLatestTick?.(token, exchange);
    if (tick) {
      if (tick.mode !== 'LIVE') {
        return null;
      }
      return tick.ltp;
    }
    return this.lastPrices.get(this.priceKey(exchange, token)) ?? null;
  }

  private rejectOrder(
    accountId: string,
    req: PlaceOrderRequest,
    segment: TradeSegment,
    lotSize: number,
    reason: string,
    nowUtc: number
  ): OrderRecord {
    const order: OrderRecord = {
      id: makeId('ord'),
      accountId,
      token: req.token,
      exchange: req.exchange,
      symbol: req.symbol,
      instrumentType: req.instrumentType,
      segment,
      side: req.side,
      orderType: req.orderType,
      quantityLots: Math.max(0, Math.floor(req.quantityLots || 0)),
      lotSize,
      quantityUnits: Math.max(0, Math.floor(req.quantityLots || 0)) * lotSize,
      limitPrice: req.limitPrice ?? null,
      triggerPrice: req.triggerPrice ?? null,
      stopLossPrice: req.stopLossPrice ?? null,
      targetPrice: req.targetPrice ?? null,
      status: 'REJECTED',
      rejectReason: reason,
      fillPrice: null,
      fillTimeUtc: null,
      slippageApplied: 0,
      reduceOnly: Boolean(req.reduceOnly),
      origin: req.origin ?? 'MANUAL',
      createdAtUtc: nowUtc,
      updatedAtUtc: nowUtc,
    };
    this.store.saveOrder(order);
    this.store.recordRiskEvent({
      accountId,
      dateIst: formatISTDate(nowUtc),
      eventType: 'ORDER_REJECTED',
      message: `${req.origin === 'AUTO' ? '[AUTO] ' : ''}${req.side} ${req.symbol}: ${reason}`,
      createdAtUtc: nowUtc,
    });
    logger.warn('paper-broker', `Order rejected (${req.symbol}): ${reason}`);
    return order;
  }

  /**
   * Checks whether a new trading day has opened and resets daily circuit-breaker counters
   * (and unlocks automatically when autoResetNextTradingDay is enabled).
   */
  syncCircuitBreakerDay(nowUtc = this.nowFn()): CircuitBreakerState {
    const todayIst = formatISTDate(nowUtc);
    const holidays = this.getHolidayDates();
    const settings = this.store.getCircuitBreakerSettings();
    const state = this.store.getCircuitBreakerState(todayIst);

    if (todayIst > state.statsDateIst && isTradingDayIST(nowUtc, holidays)) {
      const wasLocked = state.status === 'LOCKED';
      const shouldUnlock = wasLocked && settings.autoResetNextTradingDay;
      const next: CircuitBreakerState = {
        status: shouldUnlock ? 'OPEN' : state.status,
        lockedAtUtc: shouldUnlock ? null : state.lockedAtUtc,
        lockReason: shouldUnlock ? null : state.lockReason,
        lockDateIst: shouldUnlock ? null : state.lockDateIst,
        currentLossStreak: 0,
        postOverrideLossStreak: 0,
        overrideActive: false,
        dailyLossCount: 0,
        dailyLossAmount: 0,
        overridesUsedToday: 0,
        statsDateIst: todayIst,
      };
      this.store.saveCircuitBreakerState(next);

      if (shouldUnlock) {
        const account = this.store.getActiveAccount(nowUtc);
        this.store.recordRiskEvent({
          accountId: account.id,
          dateIst: todayIst,
          eventType: 'AUTO_UNLOCK',
          message: `Circuit breaker auto-reset for new trading day (${todayIst}).`,
          pnlAtEvent: 0,
          streakCount: 0,
          createdAtUtc: nowUtc,
        });
        logger.info('paper-broker', `Circuit breaker auto-reset for new trading day ${todayIst}.`);
      }
      return next;
    }

    return state;
  }

  async placeOrder(request: PlaceOrderRequest): Promise<OrderRecord> {
    const nowUtc = this.nowFn();
    const account = this.store.getActiveAccount(nowUtc);
    const segment = inferSegment(request);
    const inst = this.getInstrument?.(request.token, request.exchange) ?? null;
    const lotSize = Math.max(1, request.lotSize ?? inst?.lotSize ?? 1);
    const tickSize = request.tickSize ?? inst?.tickSize ?? 0.05;
    const dataSource = this.getDataSource();

    const cbState = this.syncCircuitBreakerDay(nowUtc);

    // 1. Kill switch check
    const risk = this.store.getRiskSettings();
    if (risk.killSwitchActive) {
      return this.rejectOrder(
        account.id,
        request,
        segment,
        lotSize,
        'Kill switch is active. Reset kill switch in Paper Trading or Settings before placing orders.',
        nowUtc
      );
    }

    // 2. Market session check (9:15 AM to 3:30 PM IST on trading days per holiday calendar)
    const holidays = this.getHolidayDates();
    if (!isMarketOpenIST(nowUtc, holidays)) {
      return this.rejectOrder(account.id, request, segment, lotSize, 'Market closed', nowUtc);
    }

    // 3. Quantity & lot size validation
    if (!Number.isInteger(request.quantityLots) || request.quantityLots <= 0) {
      return this.rejectOrder(
        account.id,
        request,
        segment,
        lotSize,
        'Quantity in lots must be a positive whole number.',
        nowUtc
      );
    }
    const quantityUnits = request.quantityLots * lotSize;

    // 4. Tick size checks for supplied prices
    if (request.orderType === 'LIMIT') {
      if (request.limitPrice == null || !isMultipleOfTick(request.limitPrice, tickSize)) {
        return this.rejectOrder(
          account.id,
          request,
          segment,
          lotSize,
          `Limit price must be a positive multiple of tick size (${tickSize}).`,
          nowUtc
        );
      }
    }
    if (request.orderType === 'STOP_LOSS') {
      if (request.triggerPrice == null || !isMultipleOfTick(request.triggerPrice, tickSize)) {
        return this.rejectOrder(
          account.id,
          request,
          segment,
          lotSize,
          `Trigger price must be a positive multiple of tick size (${tickSize}).`,
          nowUtc
        );
      }
    }
    if (request.stopLossPrice != null && !isMultipleOfTick(request.stopLossPrice, tickSize)) {
      return this.rejectOrder(
        account.id,
        request,
        segment,
        lotSize,
        `Stop-loss price must be a positive multiple of tick size (${tickSize}).`,
        nowUtc
      );
    }
    if (request.targetPrice != null && !isMultipleOfTick(request.targetPrice, tickSize)) {
      return this.rejectOrder(
        account.id,
        request,
        segment,
        lotSize,
        `Target price must be a positive multiple of tick size (${tickSize}).`,
        nowUtc
      );
    }

    // 5. Options rule & reduce-only determination
    const openPositions = this.store.getOpenPositions(account.id);
    const matchingPos = openPositions.find(
      (p) => p.token === request.token && p.exchange === request.exchange && p.segment === segment
    );
    const oppositeDirection =
      matchingPos != null &&
      ((matchingPos.side === 'LONG' && request.side === 'SELL') ||
        (matchingPos.side === 'SHORT' && request.side === 'BUY'));
    const isClosingTrade = oppositeDirection && request.quantityLots <= matchingPos!.quantityLots;

    if (request.reduceOnly && !isClosingTrade) {
      return this.rejectOrder(
        account.id,
        request,
        segment,
        lotSize,
        'Reduce-only order cannot open or increase a position.',
        nowUtc
      );
    }

    // Loss circuit breaker check: ALWAYS block entries when LOCKED, NEVER block exits/reduce-only
    if (cbState.status === 'LOCKED' && !isClosingTrade) {
      const lockedAtText = cbState.lockedAtUtc ? formatDateTimeIST(cbState.lockedAtUtc) : 'earlier today';
      return this.rejectOrder(
        account.id,
        request,
        segment,
        lotSize,
        `Account LOCKED (${cbState.lockReason ?? 'loss circuit breaker'}) at ${lockedAtText}. Losing trades: ${cbState.dailyLossCount}. Only exits/reduce-only orders, cancellations, and kill switch are allowed.`,
        nowUtc
      );
    }

    if (segment === 'OPTIONS' && request.side === 'SELL') {
      if (!matchingPos || matchingPos.side !== 'LONG') {
        return this.rejectOrder(
          account.id,
          request,
          segment,
          lotSize,
          'Selling options to open is blocked. Only buying options to open and selling existing long options to close are allowed.',
          nowUtc
        );
      }
      if (request.quantityLots > matchingPos.quantityLots) {
        return this.rejectOrder(
          account.id,
          request,
          segment,
          lotSize,
          `Cannot sell ${request.quantityLots} lot(s): only ${matchingPos.quantityLots} long lot(s) held. Shorting options is blocked.`,
          nowUtc
        );
      }
    }

    // 6. Real price requirement (only live Angel One ticks in production)
    const tick = this.getLatestTick?.(request.token, request.exchange) ?? null;
    if (tick && tick.mode !== 'LIVE') {
      return this.rejectOrder(
        account.id,
        request,
        segment,
        lotSize,
        'Refusing to fill from non-live tick.',
        nowUtc
      );
    }
    const latestPrice =
      tick?.ltp ??
      this.lastPrices.get(this.priceKey(request.exchange, request.token)) ??
      (this.allowTestReferencePrice ? (request.referencePrice ?? null) : null);

    if (request.orderType === 'MARKET' && (latestPrice === null || !Number.isFinite(latestPrice) || latestPrice <= 0)) {
      return this.rejectOrder(
        account.id,
        request,
        segment,
        lotSize,
        'No real live market price available to fill order.',
        nowUtc
      );
    }

    // 7. Risk checks before opening/increasing a position
    if (!isClosingTrade) {
      const funds = await this.getFunds();
      if (funds.dailyLossBreached) {
        return this.rejectOrder(
          account.id,
          request,
          segment,
          lotSize,
          `Max daily loss limit (${formatINR(risk.maxDailyLoss)}) breached. New orders blocked for today.`,
          nowUtc
        );
      }

      if (!matchingPos && openPositions.length >= risk.maxOpenPositions) {
        return this.rejectOrder(
          account.id,
          request,
          segment,
          lotSize,
          `Max open positions limit (${risk.maxOpenPositions}) reached.`,
          nowUtc
        );
      }

      const refPrice =
        request.orderType === 'LIMIT'
          ? (request.limitPrice ?? latestPrice ?? 0)
          : request.orderType === 'STOP_LOSS'
            ? (request.triggerPrice ?? latestPrice ?? 0)
            : (latestPrice ?? 0);

      const requiredMargin = this.computeRequiredMargin(segment, refPrice, quantityUnits, risk.futuresMarginPct);
      const estCharges = calculateTradeCharges({
        config: this.store.getChargeConfig(),
        segment,
        side: request.side,
        price: refPrice,
        quantityUnits,
      }).total;

      if (requiredMargin + estCharges > funds.availableFunds) {
        return this.rejectOrder(
          account.id,
          request,
          segment,
          lotSize,
          `Insufficient available funds. Required ${formatINR(requiredMargin + estCharges)}, available ${formatINR(funds.availableFunds)}.`,
          nowUtc
        );
      }
    }

    const order: OrderRecord = {
      id: makeId('ord'),
      accountId: account.id,
      token: request.token,
      exchange: request.exchange,
      symbol: request.symbol,
      instrumentType: request.instrumentType,
      segment,
      side: request.side,
      orderType: request.orderType,
      quantityLots: request.quantityLots,
      lotSize,
      quantityUnits,
      limitPrice: request.limitPrice ?? null,
      triggerPrice: request.triggerPrice ?? null,
      stopLossPrice: request.stopLossPrice ?? null,
      targetPrice: request.targetPrice ?? null,
      status: 'PENDING',
      rejectReason: null,
      fillPrice: null,
      fillTimeUtc: null,
      slippageApplied: 0,
      reduceOnly: Boolean(request.reduceOnly || isClosingTrade),
      origin: request.origin ?? 'MANUAL',
      createdAtUtc: nowUtc,
      updatedAtUtc: nowUtc,
    };

    this.store.saveOrder(order);

    if (request.orderType === 'MARKET' && latestPrice !== null) {
      const exec = this.store.getExecutionSettings();
      const slippage = Math.max(0, exec.slippagePoints);
      if (exec.fillDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(exec.fillDelayMs, 5000)));
      }
      const fillPrice = round2(
        request.side === 'BUY' ? latestPrice + slippage : Math.max(0.05, latestPrice - slippage)
      );
      return this.executeFill(order, fillPrice, slippage, this.nowFn());
    }

    return order;
  }

  async cancelOrder(orderId: string): Promise<OrderRecord> {
    const order = this.store.getOrderById(orderId);
    if (!order) {
      throw new Error(`Order not found: ${orderId}`);
    }
    if (order.status !== 'PENDING') {
      throw new Error(`Cannot cancel order in status ${order.status}.`);
    }
    const updated: OrderRecord = {
      ...order,
      status: 'CANCELLED',
      updatedAtUtc: this.nowFn(),
    };
    this.store.saveOrder(updated);
    return updated;
  }

  async getOrders(): Promise<OrderRecord[]> {
    const account = this.store.getActiveAccount(this.nowFn());
    return this.store.getOrders(account.id);
  }

  async getPositions(): Promise<PositionRecord[]> {
    const account = this.store.getActiveAccount(this.nowFn());
    const open = this.store.getOpenPositions(account.id);
    return open.map((p) => {
      const currentPrice = this.getCurrentPrice(p.token, p.exchange);
      const unrealizedPnl =
        currentPrice === null
          ? 0
          : round2(
              p.side === 'LONG'
                ? (currentPrice - p.avgEntryPrice) * p.quantityUnits
                : (p.avgEntryPrice - currentPrice) * p.quantityUnits
            );
      return {
        ...p,
        currentPrice,
        unrealizedPnl,
      };
    });
  }

  async getFunds(): Promise<AccountSummary> {
    const nowUtc = this.nowFn();
    const cbState = this.syncCircuitBreakerDay(nowUtc);
    const cbSettings = this.store.getCircuitBreakerSettings();
    const account = this.store.getActiveAccount(nowUtc);
    const ledger = this.store.getLedgerEntries(account.id);
    const positions = await this.getPositions();
    const orders = this.store.getOrders(account.id);
    const risk = this.store.getRiskSettings();

    const cash = round2(ledger.reduce((acc, e) => acc + e.amount, 0));
    const realizedGross = round2(
      ledger
        .filter((e) => e.entryType === 'TRADE_PNL')
        .reduce((acc, e) => acc + e.amount, 0)
    );
    const chargesPaid = round2(
      Math.abs(
        ledger
          .filter(
            (e) =>
              e.entryType === 'BROKERAGE' ||
              e.entryType === 'STT_CTT' ||
              e.entryType === 'EXCHANGE_TX' ||
              e.entryType === 'SEBI_FEE' ||
              e.entryType === 'STAMP_DUTY' ||
              e.entryType === 'GST' ||
              e.entryType === 'OTHER_CHARGES'
          )
          .reduce((acc, e) => acc + e.amount, 0)
      )
    );

    const netRealizedPnl = round2(realizedGross - chargesPaid);
    const unrealizedPnl = round2(positions.reduce((acc, p) => acc + p.unrealizedPnl, 0));
    const marginUsed = round2(positions.reduce((acc, p) => acc + p.marginUsed, 0));
    const availableFunds = round2(Math.max(0, cash - marginUsed));
    const equity = round2(cash + unrealizedPnl);
    const expectedEquity = round2(account.startingCapital + netRealizedPnl + unrealizedPnl);
    const ledgerBalanced = Math.abs(equity - expectedEquity) < 0.02;

    const todayKey = formatISTDate(nowUtc);
    const todayRealizedNet = round2(
      ledger
        .filter((e) => e.entryType !== 'CAPITAL' && formatISTDate(e.timestampUtc) === todayKey)
        .reduce((acc, e) => acc + e.amount, 0)
    );
    const todayPnl = round2(todayRealizedNet + unrealizedPnl);
    const totalPnl = round2(netRealizedPnl + unrealizedPnl);
    const dailyLossBreached = risk.maxDailyLoss > 0 && todayPnl <= -risk.maxDailyLoss;

    return {
      account,
      startingCapital: account.startingCapital,
      cash,
      equity,
      marginUsed,
      availableFunds,
      realizedPnl: netRealizedPnl,
      unrealizedPnl,
      todayPnl,
      totalPnl,
      chargesPaid,
      ledgerBalanced,
      openPositionCount: positions.length,
      pendingOrderCount: orders.filter((o) => o.status === 'PENDING').length,
      dailyLossBreached,
      killSwitchActive: risk.killSwitchActive,
      autoTradingEnabled: this.store.getAutoTradingEnabled(),
      circuitBreaker: cbState,
      circuitBreakerSettings: cbSettings,
    };
  }

  /** One-click position close at latest real price (or explicit override price for tests/square-off). */
  async closePosition(positionId: string, overridePrice?: number): Promise<OrderRecord> {
    const nowUtc = this.nowFn();
    const account = this.store.getActiveAccount(nowUtc);
    const pos = this.store.getOpenPositions(account.id).find((p) => p.id === positionId);
    if (!pos) {
      throw new Error(`Open position not found: ${positionId}`);
    }

    const side = pos.side === 'LONG' ? 'SELL' : 'BUY';
    const price = overridePrice ?? this.getCurrentPrice(pos.token, pos.exchange);
    if (price === null || !Number.isFinite(price) || price <= 0) {
      throw new Error(`No real market price available to close ${pos.symbol}.`);
    }

    const slippage = Math.max(0, this.store.getExecutionSettings().slippagePoints);
    const fillPrice = round2(side === 'BUY' ? price + slippage : Math.max(0.05, price - slippage));

    const order: OrderRecord = {
      id: makeId('ord'),
      accountId: account.id,
      token: pos.token,
      exchange: pos.exchange,
      symbol: pos.symbol,
      instrumentType: pos.instrumentType,
      segment: pos.segment,
      side,
      orderType: 'MARKET',
      quantityLots: pos.quantityLots,
      lotSize: pos.lotSize,
      quantityUnits: pos.quantityUnits,
      limitPrice: null,
      triggerPrice: null,
      stopLossPrice: null,
      targetPrice: null,
      status: 'PENDING',
      rejectReason: null,
      fillPrice: null,
      fillTimeUtc: null,
      slippageApplied: 0,
      createdAtUtc: nowUtc,
      updatedAtUtc: nowUtc,
    };
    this.store.saveOrder(order);
    return this.executeFill(order, fillPrice, slippage, nowUtc);
  }

  /** Global KILL SWITCH: cancels all pending orders, closes all open positions, locks new orders. */
  async activateKillSwitch(): Promise<{ cancelledOrders: number; closedPositions: number }> {
    const nowUtc = this.nowFn();
    const account = this.store.getActiveAccount(nowUtc);
    const risk = this.store.getRiskSettings();
    this.store.saveRiskSettings({ ...risk, killSwitchActive: true });

    let cancelledOrders = 0;
    for (const ord of this.store.getOrders(account.id)) {
      if (ord.status === 'PENDING') {
        await this.cancelOrder(ord.id);
        cancelledOrders += 1;
      }
    }

    let closedPositions = 0;
    for (const pos of this.store.getOpenPositions(account.id)) {
      const price = this.getCurrentPrice(pos.token, pos.exchange) ?? pos.avgEntryPrice;
      await this.closePosition(pos.id, price);
      closedPositions += 1;
    }

    this.store.recordRiskEvent({
      accountId: account.id,
      dateIst: formatISTDate(nowUtc),
      eventType: 'KILL_SWITCH',
      message: `Kill switch activated: cancelled ${cancelledOrders} pending order(s) and closed ${closedPositions} position(s).`,
      createdAtUtc: nowUtc,
    });
    logger.warn(
      'paper-broker',
      `KILL SWITCH activated: cancelled ${cancelledOrders} order(s), closed ${closedPositions} position(s).`
    );
    return { cancelledOrders, closedPositions };
  }

  resetKillSwitch(): void {
    const risk = this.store.getRiskSettings();
    this.store.saveRiskSettings({ ...risk, killSwitchActive: false });
  }

  /** Process an incoming tick: evaluate limit/SL orders, position SL/target exits, daily loss breach, and auto square-off. */
  async onTick(tick: Tick): Promise<void> {
    if (tick.mode !== 'LIVE') return;

    this.lastPrices.set(this.priceKey(tick.exchange, tick.token), tick.ltp);
    const nowUtc = tick.timestampUtc || this.nowFn();
    const todayKey = formatISTDate(nowUtc);

    const holidays = this.getHolidayDates();
    if (!isMarketOpenIST(nowUtc, holidays)) return;

    const account = this.store.getActiveAccount(nowUtc);
    const exec = this.store.getExecutionSettings();
    const slippage = Math.max(0, exec.slippagePoints);

    // 1. Evaluate pending LIMIT and STOP_LOSS orders
    const pending = this.store
      .getOrders(account.id)
      .filter((o) => o.status === 'PENDING' && o.token === tick.token && o.exchange === tick.exchange);

    for (const order of pending) {
      if (order.orderType === 'LIMIT' && order.limitPrice != null) {
        const crossed =
          order.side === 'BUY' ? tick.ltp <= order.limitPrice : tick.ltp >= order.limitPrice;
        if (crossed) {
          this.executeFill(order, order.limitPrice, 0, nowUtc);
        }
      } else if (order.orderType === 'STOP_LOSS' && order.triggerPrice != null) {
        const triggered =
          order.side === 'BUY' ? tick.ltp >= order.triggerPrice : tick.ltp <= order.triggerPrice;
        if (triggered) {
          const fillPrice = round2(
            order.side === 'BUY' ? tick.ltp + slippage : Math.max(0.05, tick.ltp - slippage)
          );
          this.executeFill(order, fillPrice, slippage, nowUtc);
        }
      }
    }

    // 2. Evaluate open position Stop-Loss / Target exits
    const openPositions = this.store
      .getOpenPositions(account.id)
      .filter((p) => p.token === tick.token && p.exchange === tick.exchange);

    for (const pos of openPositions) {
      const hitSL =
        pos.stopLossPrice != null &&
        (pos.side === 'LONG' ? tick.ltp <= pos.stopLossPrice : tick.ltp >= pos.stopLossPrice);
      const hitTarget =
        pos.targetPrice != null &&
        (pos.side === 'LONG' ? tick.ltp >= pos.targetPrice : tick.ltp <= pos.targetPrice);
      if (hitSL || hitTarget) {
        await this.closePosition(pos.id, tick.ltp);
        logger.info(
          'paper-broker',
          `Closed ${pos.symbol} on ${hitSL ? 'stop-loss' : 'target'} at ${formatINR(tick.ltp)}`
        );
      }
    }

    // 3. Record equity curve snapshot at most once every 30s
    if (nowUtc - this.lastSnapshotTs >= 30_000) {
      const funds = await this.getFunds();
      this.store.recordEquitySnapshot({
        accountId: account.id,
        dateIst: todayKey,
        timestampUtc: nowUtc,
        equity: funds.equity,
        cash: funds.cash,
        unrealizedPnl: funds.unrealizedPnl,
      });
      this.lastSnapshotTs = nowUtc;
      if (funds.dailyLossBreached) {
        this.store.recordRiskEvent({
          accountId: account.id,
          dateIst: todayKey,
          eventType: 'MAX_DAILY_LOSS',
          message: `Max daily loss breached (Today P&L: ${formatINR(funds.todayPnl)}). Trading halted for the day.`,
          createdAtUtc: nowUtc,
        });
      }
    }

    // 4. Auto square-off intraday positions at configured IST time (default 3:20 PM IST)
    await this.checkAutoSquareOff(nowUtc);
  }

  async checkAutoSquareOff(nowUtc = this.nowFn()): Promise<number> {
    const holidays = this.getHolidayDates();
    if (!isMarketOpenIST(nowUtc, holidays)) return 0;

    const parts = getISTParts(nowUtc);
    const exec = this.store.getExecutionSettings();
    const targetMinutes = parseClockMinutes(exec.squareOffTimeIst);

    if (parts.minutesOfDay < targetMinutes || this.lastSquareOffDate === parts.dateStr) {
      return 0;
    }

    const account = this.store.getActiveAccount(nowUtc);
    const intradayOpen = this.store
      .getOpenPositions(account.id)
      .filter((p) => p.segment !== 'EQUITY_DELIVERY');

    if (intradayOpen.length === 0) {
      this.lastSquareOffDate = parts.dateStr;
      return 0;
    }

    let closed = 0;
    for (const pos of intradayOpen) {
      const price = this.getCurrentPrice(pos.token, pos.exchange);
      if (price !== null && price > 0) {
        await this.closePosition(pos.id, price);
        closed += 1;
      }
    }
    this.lastSquareOffDate = parts.dateStr;
    this.store.recordRiskEvent({
      accountId: account.id,
      dateIst: parts.dateStr,
      eventType: 'AUTO_SQUARE_OFF',
      message: `Auto square-off at ${formatClockString12h(exec.squareOffTimeIst)} IST closed ${closed} intraday position(s).`,
      createdAtUtc: nowUtc,
    });
    logger.info('paper-broker', `Auto square-off closed ${closed} intraday position(s).`);
    return closed;
  }

  private computeRequiredMargin(
    segment: TradeSegment,
    price: number,
    quantityUnits: number,
    futuresMarginPct: number
  ): number {
    const notional = price * quantityUnits;
    if (segment === 'FUTURES') {
      return round2((notional * Math.max(1, futuresMarginPct)) / 100);
    }
    return round2(notional);
  }

  private appendChargeLedgerEntries(
    accountId: string,
    tradeId: string,
    symbol: string,
    charges: ReturnType<typeof calculateTradeCharges>,
    nowUtc: number
  ): void {
    const items: { type: LedgerEntryType; amount: number; label: string }[] = [
      { type: 'BROKERAGE', amount: charges.brokerage, label: 'Brokerage' },
      { type: 'STT_CTT', amount: charges.sttCtt, label: 'STT/CTT' },
      { type: 'EXCHANGE_TX', amount: charges.exchangeTxCharge, label: 'Exchange transaction charge' },
      { type: 'SEBI_FEE', amount: charges.sebiTurnoverFee, label: 'SEBI turnover fee' },
      { type: 'STAMP_DUTY', amount: charges.stampDuty, label: 'Stamp duty' },
      { type: 'GST', amount: charges.gst, label: 'GST' },
      { type: 'OTHER_CHARGES', amount: charges.otherCharges, label: 'Other charges' },
    ];
    for (const item of items) {
      if (item.amount > 0) {
        this.store.appendLedgerEntry({
          accountId,
          timestampUtc: nowUtc,
          entryType: item.type,
          amount: -item.amount,
          refId: tradeId,
          description: `${item.label} (${symbol})`,
        });
      }
    }
  }

  private executeFill(
    order: OrderRecord,
    fillPrice: number,
    slippageApplied: number,
    nowUtc: number
  ): OrderRecord {
    const filled: OrderRecord = {
      ...order,
      status: 'FILLED',
      fillPrice,
      fillTimeUtc: nowUtc,
      slippageApplied,
      updatedAtUtc: nowUtc,
    };
    this.store.saveOrder(filled);

    // Versioned charges: use strictly the config effective at execution time
    const chargeVersionRec = this.store.getChargeVersionAt(nowUtc);
    const charges = calculateTradeCharges({
      config: chargeVersionRec.config,
      segment: order.segment,
      side: order.side,
      price: fillPrice,
      quantityUnits: order.quantityUnits,
    });
    const risk = this.store.getRiskSettings();
    const dataSource = this.getDataSource();
    const tradeId = makeId('trd');

    const openPositions = this.store.getOpenPositions(order.accountId);
    const existing = openPositions.find(
      (p) => p.token === order.token && p.exchange === order.exchange && p.segment === order.segment
    );

    if (!existing) {
      // Open a new position
      const marginUsed = this.computeRequiredMargin(
        order.segment,
        fillPrice,
        order.quantityUnits,
        risk.futuresMarginPct
      );
      const posId = makeId('pos');
      this.store.savePosition({
        id: posId,
        accountId: order.accountId,
        token: order.token,
        exchange: order.exchange,
        symbol: order.symbol,
        instrumentType: order.instrumentType,
        segment: order.segment,
        side: order.side === 'BUY' ? 'LONG' : 'SHORT',
        quantityLots: order.quantityLots,
        lotSize: order.lotSize,
        quantityUnits: order.quantityUnits,
        avgEntryPrice: fillPrice,
        stopLossPrice: order.stopLossPrice,
        targetPrice: order.targetPrice,
        marginUsed,
        openCharges: charges.total,
        realizedPnl: 0,
        openedAtUtc: nowUtc,
        updatedAtUtc: nowUtc,
        isOpen: true,
      });

      this.appendChargeLedgerEntries(order.accountId, tradeId, order.symbol, charges, nowUtc);

      const trade: TradeRecord = {
        id: tradeId,
        accountId: order.accountId,
        orderId: order.id,
        positionId: posId,
        token: order.token,
        exchange: order.exchange,
        symbol: order.symbol,
        instrumentType: order.instrumentType,
        segment: order.segment,
        side: order.side,
        action: 'OPEN',
        quantityLots: order.quantityLots,
        lotSize: order.lotSize,
        quantityUnits: order.quantityUnits,
        entryPrice: fillPrice,
        exitPrice: null,
        price: fillPrice,
        grossPnl: 0,
        brokerage: charges.brokerage,
        sttCtt: charges.sttCtt,
        exchangeTxCharge: charges.exchangeTxCharge,
        sebiTurnoverFee: charges.sebiTurnoverFee,
        stampDuty: charges.stampDuty,
        gst: charges.gst,
        otherCharges: charges.otherCharges,
        totalCharges: charges.total,
        netPnl: round2(-charges.total),
        chargeVersion: chargeVersionRec.version,
        roundTripNetPnl: null,
        executedAtUtc: nowUtc,
        dataSource,
      };
      this.store.saveTrade(trade);
      return filled;
    }

    const sameDirection =
      (existing.side === 'LONG' && order.side === 'BUY') ||
      (existing.side === 'SHORT' && order.side === 'SELL');

    if (sameDirection) {
      // Scale into existing position
      const totalUnits = existing.quantityUnits + order.quantityUnits;
      const totalLots = existing.quantityLots + order.quantityLots;
      const avgEntry = round2(
        (existing.avgEntryPrice * existing.quantityUnits + fillPrice * order.quantityUnits) /
          totalUnits
      );
      const marginUsed = this.computeRequiredMargin(
        order.segment,
        avgEntry,
        totalUnits,
        risk.futuresMarginPct
      );
      this.store.savePosition({
        ...existing,
        quantityLots: totalLots,
        quantityUnits: totalUnits,
        avgEntryPrice: avgEntry,
        marginUsed,
        openCharges: round2((existing.openCharges ?? 0) + charges.total),
        stopLossPrice: order.stopLossPrice ?? existing.stopLossPrice,
        targetPrice: order.targetPrice ?? existing.targetPrice,
        updatedAtUtc: nowUtc,
      });

      this.appendChargeLedgerEntries(order.accountId, tradeId, order.symbol, charges, nowUtc);
      this.store.saveTrade({
        id: tradeId,
        accountId: order.accountId,
        orderId: order.id,
        positionId: existing.id,
        token: order.token,
        exchange: order.exchange,
        symbol: order.symbol,
        instrumentType: order.instrumentType,
        segment: order.segment,
        side: order.side,
        action: 'OPEN',
        quantityLots: order.quantityLots,
        lotSize: order.lotSize,
        quantityUnits: order.quantityUnits,
        entryPrice: fillPrice,
        exitPrice: null,
        price: fillPrice,
        grossPnl: 0,
        brokerage: charges.brokerage,
        sttCtt: charges.sttCtt,
        exchangeTxCharge: charges.exchangeTxCharge,
        sebiTurnoverFee: charges.sebiTurnoverFee,
        stampDuty: charges.stampDuty,
        gst: charges.gst,
        otherCharges: charges.otherCharges,
        totalCharges: charges.total,
        netPnl: round2(-charges.total),
        chargeVersion: chargeVersionRec.version,
        roundTripNetPnl: null,
        executedAtUtc: nowUtc,
        dataSource,
      });
      return filled;
    }

    // Close (partial or full) existing position
    const closeUnits = Math.min(existing.quantityUnits, order.quantityUnits);
    const closeLots = Math.min(existing.quantityLots, order.quantityLots);
    const grossPnl = round2(
      existing.side === 'LONG'
        ? (fillPrice - existing.avgEntryPrice) * closeUnits
        : (existing.avgEntryPrice - fillPrice) * closeUnits
    );
    const netPnl = round2(grossPnl - charges.total);
    const remainingUnits = existing.quantityUnits - closeUnits;
    const remainingLots = existing.quantityLots - closeLots;

    // Pro-rated opening leg charges for accurate round-trip P&L (without double-counting in ledger)
    const allocatedEntryCharges = round2(
      (existing.openCharges ?? 0) * (closeUnits / Math.max(1, existing.quantityUnits))
    );
    const remainingOpenCharges = round2(
      Math.max(0, (existing.openCharges ?? 0) - allocatedEntryCharges)
    );
    const roundTripNetPnl = round2(grossPnl - charges.total - allocatedEntryCharges);

    if (grossPnl !== 0) {
      this.store.appendLedgerEntry({
        accountId: order.accountId,
        timestampUtc: nowUtc,
        entryType: 'TRADE_PNL',
        amount: grossPnl,
        refId: tradeId,
        description: `Realised P&L closing ${closeLots} lot(s) ${order.symbol} @ ${formatINR(fillPrice)}`,
      });
    }
    this.appendChargeLedgerEntries(order.accountId, tradeId, order.symbol, charges, nowUtc);

    this.store.savePosition({
      ...existing,
      quantityLots: remainingLots,
      quantityUnits: remainingUnits,
      marginUsed:
        remainingUnits > 0
          ? this.computeRequiredMargin(
              order.segment,
              existing.avgEntryPrice,
              remainingUnits,
              risk.futuresMarginPct
            )
          : 0,
      openCharges: remainingOpenCharges,
      realizedPnl: round2(existing.realizedPnl + netPnl),
      updatedAtUtc: nowUtc,
      isOpen: remainingUnits > 0,
    });

    this.store.saveTrade({
      id: tradeId,
      accountId: order.accountId,
      orderId: order.id,
      positionId: existing.id,
      token: order.token,
      exchange: order.exchange,
      symbol: order.symbol,
      instrumentType: order.instrumentType,
      segment: order.segment,
      side: order.side,
      action: 'CLOSE',
      quantityLots: closeLots,
      lotSize: order.lotSize,
      quantityUnits: closeUnits,
      entryPrice: existing.avgEntryPrice,
      exitPrice: fillPrice,
      price: fillPrice,
      grossPnl,
      brokerage: charges.brokerage,
      sttCtt: charges.sttCtt,
      exchangeTxCharge: charges.exchangeTxCharge,
      sebiTurnoverFee: charges.sebiTurnoverFee,
      stampDuty: charges.stampDuty,
      gst: charges.gst,
      otherCharges: charges.otherCharges,
      totalCharges: charges.total,
      netPnl,
      chargeVersion: chargeVersionRec.version,
      roundTripNetPnl,
      executedAtUtc: nowUtc,
      dataSource,
    });

    // Update loss circuit breaker streak & check lock threshold
    this.updateCircuitBreakerOnClosedTrade(roundTripNetPnl, order.accountId, nowUtc);

    return filled;
  }

  private computeTodayRealizedPnl(accountId: string, todayKey: string): number {
    const ledger = this.store.getLedgerEntries(accountId);
    return round2(
      ledger
        .filter((e) => e.entryType !== 'CAPITAL' && formatISTDate(e.timestampUtc) === todayKey)
        .reduce((sum, e) => sum + e.amount, 0)
    );
  }

  private updateCircuitBreakerOnClosedTrade(
    roundTripNetPnl: number,
    accountId: string,
    nowUtc: number
  ): void {
    const settings = this.store.getCircuitBreakerSettings();
    const state = this.syncCircuitBreakerDay(nowUtc);
    const todayKey = formatISTDate(nowUtc);

    let nextStreak = state.currentLossStreak;
    let nextPostOverrideStreak = state.postOverrideLossStreak;
    let nextDailyCount = state.dailyLossCount;
    let nextDailyAmount = state.dailyLossAmount;

    if (roundTripNetPnl < 0) {
      nextStreak += 1;
      nextDailyCount += 1;
      nextDailyAmount = round2(nextDailyAmount + Math.abs(roundTripNetPnl));
      if (state.overrideActive) {
        nextPostOverrideStreak += 1;
      }
    } else if (roundTripNetPnl > 0) {
      // Win resets losing streak
      nextStreak = 0;
      if (state.overrideActive) {
        nextPostOverrideStreak = 0;
      }
    }
    // Break-even (=== 0): neither adds to nor resets the losing streak.

    let nextState: CircuitBreakerState = {
      ...state,
      currentLossStreak: nextStreak,
      postOverrideLossStreak: nextPostOverrideStreak,
      dailyLossCount: nextDailyCount,
      dailyLossAmount: nextDailyAmount,
      statsDateIst: todayKey,
    };

    if (settings.enabled && state.status !== 'LOCKED') {
      let lockReason: string | null = null;
      if (
        state.overrideActive &&
        settings.postOverrideLossLimit > 0 &&
        nextPostOverrideStreak >= settings.postOverrideLossLimit
      ) {
        lockReason = `Post-override loss limit hit (${nextPostOverrideStreak} additional consecutive loss${nextPostOverrideStreak === 1 ? '' : 'es'})`;
      } else if (settings.maxConsecutiveLosses > 0 && nextStreak >= settings.maxConsecutiveLosses) {
        lockReason = `${nextStreak} consecutive losing trades`;
      } else if (
        settings.maxDailyLossesEnabled &&
        settings.maxDailyLosses > 0 &&
        nextDailyCount >= settings.maxDailyLosses
      ) {
        lockReason = `${nextDailyCount} losing trades today (limit ${settings.maxDailyLosses})`;
      }

      if (lockReason) {
        nextState = {
          ...nextState,
          status: 'LOCKED',
          lockedAtUtc: nowUtc,
          lockReason,
          lockDateIst: todayKey,
          overrideActive: false,
          postOverrideLossStreak: 0,
        };
        const pnlNow = this.computeTodayRealizedPnl(accountId, todayKey);
        this.store.recordRiskEvent({
          accountId,
          dateIst: todayKey,
          eventType: 'LOCK',
          message: `Trading LOCKED: ${lockReason}. Losing trades today: ${nextDailyCount}.`,
          pnlAtEvent: pnlNow,
          streakCount: nextStreak,
          createdAtUtc: nowUtc,
        });
        logger.warn('paper-broker', `Loss circuit breaker LOCKED: ${lockReason}`);
      }
    }

    this.store.saveCircuitBreakerState(nextState);
  }

  /**
   * Server-enforced "I accept my risk" override.
   * Requires: LOCKED state, daily override allowance left, cooldown elapsed,
   * checkbox acknowledgement, and exact phrase "I ACCEPT MY RISK".
   */
  overrideCircuitBreaker(req: OverrideRequest): CircuitBreakerState {
    const nowUtc = this.nowFn();
    const state = this.syncCircuitBreakerDay(nowUtc);
    const settings = this.store.getCircuitBreakerSettings();

    if (state.status !== 'LOCKED') {
      throw new Error('Circuit breaker is not currently locked.');
    }
    if (state.overridesUsedToday >= settings.maxOverridesPerDay) {
      throw new Error(
        `Daily override limit reached (${settings.maxOverridesPerDay}/${settings.maxOverridesPerDay}). Account remains locked until the next trading day.`
      );
    }

    const cooldownMs = Math.max(0, settings.overrideCooldownMinutes) * 60_000;
    const elapsedMs = state.lockedAtUtc !== null ? nowUtc - state.lockedAtUtc : 0;
    if (elapsedMs < cooldownMs) {
      const remainingSec = Math.ceil((cooldownMs - elapsedMs) / 1000);
      const mins = Math.floor(remainingSec / 60);
      const secs = remainingSec % 60;
      throw new Error(
        `Cooldown active: wait ${mins}m ${secs}s more before overriding.`
      );
    }

    if (!req.acknowledged) {
      throw new Error('You must tick "I understand I am overriding my own rule".');
    }
    if (req.phrase !== 'I ACCEPT MY RISK') {
      throw new Error('Type the exact phrase "I ACCEPT MY RISK" to confirm.');
    }

    const account = this.store.getActiveAccount(nowUtc);
    const todayKey = formatISTDate(nowUtc);
    const pnlNow = this.computeTodayRealizedPnl(account.id, todayKey);
    const nextOverridesUsed = state.overridesUsedToday + 1;

    const unlocked: CircuitBreakerState = {
      ...state,
      status: 'OPEN',
      lockedAtUtc: null,
      lockReason: null,
      lockDateIst: null,
      overrideActive: true,
      postOverrideLossStreak: 0,
      overridesUsedToday: nextOverridesUsed,
    };
    this.store.saveCircuitBreakerState(unlocked);

    this.store.recordRiskEvent({
      accountId: account.id,
      dateIst: todayKey,
      eventType: 'OVERRIDE',
      message: `Override accepted (${nextOverridesUsed}/${settings.maxOverridesPerDay}). Re-locks after ${settings.postOverrideLossLimit} additional consecutive loss(es).`,
      pnlAtEvent: pnlNow,
      streakCount: state.currentLossStreak,
      createdAtUtc: nowUtc,
    });
    logger.warn(
      'paper-broker',
      `Circuit breaker OVERRIDE accepted (${nextOverridesUsed}/${settings.maxOverridesPerDay}).`
    );
    return unlocked;
  }

  /**
   * Records a strategy signal.
   * When Auto trading is OFF, signals are ALWAYS recorded and NEVER turned into orders.
   */
  async recordStrategySignal(input: {
    token: string;
    exchange: 'NSE' | 'NFO';
    symbol: string;
    instrumentType: 'INDEX' | 'EQUITY' | 'FUTURES' | 'OPTIONS';
    segment?: TradeSegment;
    side: OrderSide;
    quantityLots: number;
    strategyName: string;
    reason: string;
    referencePrice?: number | null;
  }): Promise<StrategySignalRecord> {
    const nowUtc = this.nowFn();
    const segment = input.segment ?? (input.instrumentType === 'FUTURES' ? 'FUTURES' : 'EQUITY_INTRADAY');
    const autoOn = this.store.getAutoTradingEnabled();

    if (!autoOn) {
      const sig: StrategySignalRecord = {
        id: makeId('sig'),
        token: input.token,
        exchange: input.exchange,
        symbol: input.symbol,
        instrumentType: input.instrumentType,
        segment,
        side: input.side,
        quantityLots: input.quantityLots,
        strategyName: input.strategyName,
        reason: input.reason,
        status: 'RECORDED_AUTO_OFF',
        orderId: null,
        message: 'Auto trading is OFF — signal recorded only, no order placed.',
        createdAtUtc: nowUtc,
      };
      this.store.saveStrategySignal(sig);
      return sig;
    }

    const order = await this.placeOrder({
      token: input.token,
      exchange: input.exchange,
      symbol: input.symbol,
      instrumentType: input.instrumentType,
      segment,
      side: input.side,
      orderType: 'MARKET',
      quantityLots: input.quantityLots,
      referencePrice: input.referencePrice ?? null,
      origin: 'AUTO',
    });

    const isLockedRejection =
      order.status === 'REJECTED' && (order.rejectReason ?? '').includes('LOCKED');

    if (isLockedRejection) {
      const account = this.store.getActiveAccount(nowUtc);
      this.store.recordRiskEvent({
        accountId: account.id,
        dateIst: formatISTDate(nowUtc),
        eventType: 'AUTO_SIGNAL_BLOCKED',
        message: `Auto signal ${input.side} ${input.symbol} blocked while account is LOCKED.`,
        streakCount: this.store.getCircuitBreakerState(formatISTDate(nowUtc)).currentLossStreak,
        createdAtUtc: nowUtc,
      });
    }

    const sig: StrategySignalRecord = {
      id: makeId('sig'),
      token: input.token,
      exchange: input.exchange,
      symbol: input.symbol,
      instrumentType: input.instrumentType,
      segment,
      side: input.side,
      quantityLots: input.quantityLots,
      strategyName: input.strategyName,
      reason: input.reason,
      status:
        order.status === 'FILLED' || order.status === 'PENDING'
          ? 'EXECUTED'
          : isLockedRejection
            ? 'BLOCKED_LOCKED'
            : 'REJECTED',
      orderId: order.id,
      message:
        order.status === 'FILLED'
          ? `Executed paper order @ ${formatINR(order.fillPrice ?? 0)}`
          : order.status === 'PENDING'
            ? 'Order placed (PENDING).'
            : order.rejectReason ?? 'Order rejected.',
      createdAtUtc: nowUtc,
    };
    this.store.saveStrategySignal(sig);
    return sig;
  }

  // Convenience accessors for REST API & reports
  getTrades(): TradeRecord[] {
    return this.store.getTrades(this.store.getActiveAccount(this.nowFn()).id);
  }

  getLedger(): LedgerEntry[] {
    return this.store.getLedgerEntries(this.store.getActiveAccount(this.nowFn()).id);
  }

  resetAccount(startingCapital: number) {
    const nowUtc = this.nowFn();
    const res = this.store.resetAccount(startingCapital, nowUtc);
    this.store.saveCircuitBreakerState({
      status: 'OPEN',
      lockedAtUtc: null,
      lockReason: null,
      lockDateIst: null,
      currentLossStreak: 0,
      postOverrideLossStreak: 0,
      overrideActive: false,
      dailyLossCount: 0,
      dailyLossAmount: 0,
      overridesUsedToday: 0,
      statsDateIst: formatISTDate(nowUtc),
    });
    return res;
  }
}
