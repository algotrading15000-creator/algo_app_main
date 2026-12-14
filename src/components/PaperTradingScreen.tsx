import { useCallback, useEffect, useState } from 'react';
import {
  AlertOctagon,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { HealthStatus, Instrument } from '../shared/types.ts';
import type {
  AccountSummary,
  LedgerEntry,
  OrderRecord,
  OrderSide,
  OrderType,
  PositionRecord,
  RiskEventRecord,
  StrategySignalRecord,
  TradeRecord,
  TradeSegment,
} from '../shared/paperTypes.ts';
import {
  formatDateTimeIST,
  formatINR,
  formatNumberIN,
  formatSignedINR,
  pnlColorVar,
} from '../shared/format.ts';
import { api } from '../lib/api.ts';
import { AutoTradingToggle } from './paper/AutoTradingToggle.tsx';
import { LockedBanner } from './paper/LockedBanner.tsx';
import { OverrideRiskModal } from './paper/OverrideRiskModal.tsx';

interface PaperTradingScreenProps {
  defaultInstrument: Instrument;
  health: HealthStatus | null;
}

type PaperTab = 'positions' | 'orders' | 'trades' | 'ledger' | 'risk_events' | 'signals';

export function PaperTradingScreen({ defaultInstrument, health }: PaperTradingScreenProps) {
  const [summary, setSummary] = useState<AccountSummary | null>(null);
  const [positions, setPositions] = useState<PositionRecord[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [trades, setTrades] = useState<TradeRecord[]>([]);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [riskEvents, setRiskEvents] = useState<RiskEventRecord[]>([]);
  const [signals, setSignals] = useState<StrategySignalRecord[]>([]);
  const [activeTab, setActiveTab] = useState<PaperTab>('positions');
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [chargesUnverified, setChargesUnverified] = useState(false);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [autoToggleBusy, setAutoToggleBusy] = useState(false);

  // Order ticket state
  const [selectedInstrument, setSelectedInstrument] = useState<Instrument>(defaultInstrument);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Instrument[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [side, setSide] = useState<OrderSide>('BUY');
  const [orderType, setOrderType] = useState<OrderType>('MARKET');
  const [segment, setSegment] = useState<TradeSegment>(
    defaultInstrument.instrumentType === 'FUTURES' ? 'FUTURES' : 'EQUITY_INTRADAY'
  );
  const [quantityLots, setQuantityLots] = useState('1');
  const [limitPrice, setLimitPrice] = useState('');
  const [triggerPrice, setTriggerPrice] = useState('');
  const [stopLossPrice, setStopLossPrice] = useState('');
  const [targetPrice, setTargetPrice] = useState('');
  const [reduceOnly, setReduceOnly] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Reset modal state (no window.confirm)
  const [resetOpen, setResetOpen] = useState(false);
  const [resetCapital, setResetCapital] = useState('100000');
  const [killConfirmOpen, setKillConfirmOpen] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [sumRes, posRes, ordRes, trdRes, ldgRes, settingsRes, evRes, sigRes] = await Promise.all([
        api.getPaperSummary(),
        api.getPaperPositions(),
        api.getPaperOrders(),
        api.getPaperTrades(),
        api.getPaperLedger(),
        api.getPaperSettings(),
        typeof api.getAllPaperRiskEvents === 'function'
          ? api.getAllPaperRiskEvents()
          : Promise.resolve({ events: [], dateIst: 'ALL' }),
        typeof api.getStrategySignals === 'function'
          ? api.getStrategySignals()
          : Promise.resolve({ signals: [] }),
      ]);
      setSummary(sumRes);
      setPositions(posRes.positions);
      setOrders(ordRes.orders);
      setTrades(trdRes.trades);
      setLedger(ldgRes.entries);
      setChargesUnverified(!settingsRes.charges.verified);
      setRiskEvents(evRes.events);
      setSignals(sigRes.signals);
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
    const timer = window.setInterval(loadAll, 5000);
    return () => window.clearInterval(timer);
  }, [loadAll]);

  useEffect(() => {
    if (!searchOpen) return;
    let active = true;
    const t = window.setTimeout(async () => {
      try {
        const res = await api.searchInstruments({ q: searchQuery, limit: 15 });
        if (active) setSearchResults(res.items);
      } catch {
        if (active) setSearchResults([]);
      }
    }, 150);
    return () => {
      active = false;
      window.clearTimeout(t);
    };
  }, [searchQuery, searchOpen]);

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    setSubmitting(true);
    try {
      const lots = Number(quantityLots);
      const res = await api.placePaperOrder({
        token: selectedInstrument.token,
        exchange: selectedInstrument.exchange,
        symbol: selectedInstrument.symbol,
        instrumentType: selectedInstrument.instrumentType,
        segment,
        side,
        orderType,
        quantityLots: lots,
        lotSize: selectedInstrument.lotSize || 1,
        tickSize: selectedInstrument.tickSize || 0.05,
        limitPrice: orderType === 'LIMIT' ? Number(limitPrice) || null : null,
        triggerPrice: orderType === 'STOP_LOSS' ? Number(triggerPrice) || null : null,
        stopLossPrice: stopLossPrice.trim() ? Number(stopLossPrice) : null,
        targetPrice: targetPrice.trim() ? Number(targetPrice) : null,
        reduceOnly,
        origin: 'MANUAL',
      });
      setBanner({
        type: 'ok',
        text: `${res.order.side} ${res.order.quantityLots} lot(s) ${res.order.symbol} — ${res.order.status}${res.order.fillPrice ? ` @ ${formatINR(res.order.fillPrice)}` : ''}`,
      });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    } finally {
      setSubmitting(false);
    }
  };

  const handleClosePosition = async (posId: string) => {
    setBanner(null);
    try {
      const res = await api.closePaperPosition(posId);
      setBanner({
        type: 'ok',
        text: `Closed position via ${res.order.symbol} (${res.order.status})`,
      });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    setBanner(null);
    try {
      await api.cancelPaperOrder(orderId);
      setBanner({ type: 'ok', text: 'Pending order cancelled.' });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    }
  };

  const handleResetConfirm = async () => {
    const cap = Number(resetCapital);
    if (!Number.isFinite(cap) || cap < 1000) {
      setBanner({ type: 'err', text: 'Starting capital must be at least ₹1,000.' });
      return;
    }
    try {
      await api.resetPaperAccount(cap);
      setResetOpen(false);
      setBanner({
        type: 'ok',
        text: `Previous paper account archived. New account started with ${formatINR(cap)}.`,
      });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    }
  };

  const handleKillSwitch = async () => {
    try {
      const res = await api.activateKillSwitch();
      setKillConfirmOpen(false);
      setBanner({
        type: 'ok',
        text: `Kill switch activated: cancelled ${res.cancelledOrders} pending order(s), closed ${res.closedPositions} position(s). Trading halted.`,
      });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    }
  };

  const handleResetKillSwitch = async () => {
    try {
      await api.resetKillSwitch();
      setBanner({ type: 'ok', text: 'Kill switch cleared. Trading resumed.' });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    }
  };

  const handleToggleAutoTrading = async (next: boolean) => {
    setAutoToggleBusy(true);
    try {
      const res = await api.setAutoTrading(next);
      setSummary(res.summary);
      setBanner({
        type: 'ok',
        text: next
          ? 'Auto trading turned ON. Strategy signals will submit orders subject to risk locks.'
          : 'Auto trading turned OFF. Strategy signals will be recorded only.',
      });
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    } finally {
      setAutoToggleBusy(false);
    }
  };

  const handleConfirmOverride = async (payload: { acknowledged: boolean; phrase: string }) => {
    const res = await api.overrideCircuitBreaker(payload);
    setSummary(res.summary);
    setBanner({
      type: 'ok',
      text: 'Circuit breaker overridden. This override has been logged permanently in Risk Events.',
    });
    await loadAll();
  };

  const summaryCards = summary
    ? [
        { label: 'Starting Capital', value: formatINR(summary.startingCapital) },
        { label: 'Cash', value: formatINR(summary.cash) },
        { label: 'Equity', value: formatINR(summary.equity) },
        { label: 'Margin Used', value: formatINR(summary.marginUsed) },
        { label: 'Available Funds', value: formatINR(summary.availableFunds) },
        {
          label: "Today's P&L",
          value: formatSignedINR(summary.todayPnl),
          color: pnlColorVar(summary.todayPnl),
        },
        {
          label: 'Total P&L',
          value: formatSignedINR(summary.totalPnl),
          color: pnlColorVar(summary.totalPnl),
        },
        { label: 'Charges Paid', value: formatINR(summary.chargesPaid) },
      ]
    : [];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      {/* Header & Global Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            Paper Trading
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Simulated execution only. Zero live orders. Session: 9:15 AM – 3:30 PM IST · Source:{' '}
            <span className="font-mono-tabular font-semibold text-[var(--text-secondary)]">
              {health?.dataSource ?? 'ANGEL'}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <AutoTradingToggle
            enabled={Boolean(summary?.autoTradingEnabled)}
            disabled={autoToggleBusy}
            onToggle={handleToggleAutoTrading}
          />

          <button
            type="button"
            onClick={loadAll}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>

          <button
            type="button"
            onClick={() => {
              setResetCapital(String(summary?.startingCapital ?? 100000));
              setResetOpen(true);
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Account
          </button>

          {summary?.killSwitchActive ? (
            <button
              type="button"
              onClick={handleResetKillSwitch}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90"
              style={{ background: 'var(--green-gradient)', color: 'var(--text-on-accent)' }}
            >
              Resume Trading (Clear Kill Switch)
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setKillConfirmOpen(true)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-bold uppercase tracking-wide transition-opacity hover:opacity-90"
              style={{
                backgroundColor: 'var(--tv-down)',
                borderColor: 'var(--tv-down)',
                color: '#ffffff',
              }}
            >
              <AlertOctagon className="h-3.5 w-3.5" />
              Kill Switch
            </button>
          )}
        </div>
      </div>

      {/* Warning banners */}
      {chargesUnverified && (
        <div
          className="flex items-center gap-2 rounded-md border px-4 py-2 text-xs font-medium"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            borderColor: 'var(--accent-amber)',
            color: 'var(--accent-amber-text)',
          }}
        >
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>
            Brokerage &amp; statutory charge rates are UNVERIFIED placeholder zeros. Copy rates
            from your broker&apos;s brokerage calculator in Settings and mark them verified.
          </span>
        </div>
      )}

      {summary?.circuitBreaker && summary.circuitBreakerSettings && (
        <LockedBanner
          state={summary.circuitBreaker}
          settings={summary.circuitBreakerSettings}
          onRequestOverride={() => setOverrideOpen(true)}
        />
      )}

      {(summary?.killSwitchActive || summary?.dailyLossBreached) && (
        <div
          className="flex items-center gap-2 rounded-md border px-4 py-2 text-xs font-semibold"
          style={{
            backgroundColor: 'var(--tv-down-soft)',
            borderColor: 'var(--tv-down)',
            color: 'var(--tv-down)',
          }}
        >
          <AlertOctagon className="h-4 w-4 shrink-0" />
          <span>
            {summary.killSwitchActive
              ? 'KILL SWITCH ACTIVE: New paper orders are halted until cleared.'
              : 'MAX DAILY LOSS BREACHED: Paper trading is halted for today.'}
          </span>
        </div>
      )}

      {banner && (
        <div
          className="flex items-center justify-between rounded-md border px-4 py-2 text-xs"
          style={{
            backgroundColor:
              banner.type === 'ok' ? 'var(--accent-green-soft)' : 'var(--tv-down-soft)',
            borderColor: banner.type === 'ok' ? 'var(--accent-green)' : 'var(--tv-down)',
            color: banner.type === 'ok' ? 'var(--accent-green-text)' : 'var(--tv-down)',
          }}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="cursor-pointer opacity-80 hover:opacity-100"
            aria-label="Dismiss message"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Account Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {summaryCards.map((card) => (
          <div
            key={card.label}
            className="rounded-lg border p-3.5"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
              {card.label}
            </div>
            <div
              className="font-mono-tabular mt-1 text-base font-semibold"
              style={{ color: card.color ?? 'var(--text-primary)' }}
            >
              {card.value}
            </div>
          </div>
        ))}
      </div>

      {/* Main Layout: Order Ticket + Tabbed Tables */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Order Ticket */}
        <form
          onSubmit={handlePlaceOrder}
          className="space-y-3 rounded-lg border p-4 lg:col-span-4"
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Order Ticket</h3>
            <span className="text-[11px] text-[var(--text-muted)]">
              Lot: {formatNumberIN(selectedInstrument.lotSize || 1)} · Tick:{' '}
              {selectedInstrument.tickSize || 0.05}
            </span>
          </div>

          {/* Instrument picker */}
          <div className="relative">
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">Instrument</label>
            <div
              className="flex items-center gap-2 rounded-md border px-2.5 py-1.5"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
            >
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              <input
                type="text"
                value={searchOpen ? searchQuery : `${selectedInstrument.symbol} (${selectedInstrument.exchange})`}
                onFocus={() => {
                  setSearchQuery('');
                  setSearchOpen(true);
                }}
                onChange={(e) => setSearchQuery(e.target.value)}
                onBlur={() => window.setTimeout(() => setSearchOpen(false), 180)}
                placeholder="Search NSE/NFO symbol..."
                className="w-full bg-transparent text-xs text-[var(--text-primary)] outline-none"
              />
            </div>
            {searchOpen && (
              <div
                className="absolute left-0 right-0 z-20 mt-1 max-h-52 overflow-y-auto rounded-md border shadow-xl"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                {searchResults.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-[var(--text-muted)]">No instruments</div>
                ) : (
                  searchResults.map((inst) => (
                    <button
                      key={`${inst.exchange}:${inst.token}`}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setSelectedInstrument(inst);
                        setSegment(
                          inst.instrumentType === 'FUTURES' ? 'FUTURES' : 'EQUITY_INTRADAY'
                        );
                        setSearchOpen(false);
                      }}
                      className="flex w-full cursor-pointer items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-[var(--bg-panel)]"
                    >
                      <span className="font-medium text-[var(--text-primary)]">{inst.symbol}</span>
                      <span className="text-[10px] text-[var(--text-muted)]">
                        {inst.exchange} · {inst.instrumentType}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Side toggle */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setSide('BUY')}
              className="cursor-pointer rounded-md py-2 text-xs font-bold transition-opacity"
              style={{
                backgroundColor: side === 'BUY' ? 'var(--tv-up)' : 'var(--bg-elevated)',
                color: side === 'BUY' ? '#ffffff' : 'var(--text-secondary)',
              }}
            >
              BUY
            </button>
            <button
              type="button"
              onClick={() => setSide('SELL')}
              className="cursor-pointer rounded-md py-2 text-xs font-bold transition-opacity"
              style={{
                backgroundColor: side === 'SELL' ? 'var(--tv-down)' : 'var(--bg-elevated)',
                color: side === 'SELL' ? '#ffffff' : 'var(--text-secondary)',
              }}
            >
              SELL
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-[11px] text-[var(--text-muted)]">Segment</label>
              <select
                value={segment}
                onChange={(e) => setSegment(e.target.value as TradeSegment)}
                className="w-full rounded-md border px-2 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              >
                <option value="EQUITY_INTRADAY">Equity Intraday</option>
                <option value="EQUITY_DELIVERY">Equity Delivery</option>
                <option value="FUTURES">Futures</option>
                <option value="OPTIONS">Options (Buy Only)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--text-muted)]">Order Type</label>
              <select
                value={orderType}
                onChange={(e) => setOrderType(e.target.value as OrderType)}
                className="w-full rounded-md border px-2 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              >
                <option value="MARKET">MARKET</option>
                <option value="LIMIT">LIMIT</option>
                <option value="STOP_LOSS">STOP LOSS</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                Quantity (lots)
              </label>
              <input
                type="number"
                min={1}
                step={1}
                value={quantityLots}
                onChange={(e) => setQuantityLots(e.target.value)}
                className="font-mono-tabular w-full rounded-md border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </div>

            {orderType === 'LIMIT' && (
              <div>
                <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                  Limit Price (₹)
                </label>
                <input
                  type="number"
                  step="any"
                  value={limitPrice}
                  onChange={(e) => setLimitPrice(e.target.value)}
                  className="font-mono-tabular w-full rounded-md border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-subtle)',
                  }}
                />
              </div>
            )}

            {orderType === 'STOP_LOSS' && (
              <div>
                <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                  Trigger Price (₹)
                </label>
                <input
                  type="number"
                  step="any"
                  value={triggerPrice}
                  onChange={(e) => setTriggerPrice(e.target.value)}
                  className="font-mono-tabular w-full rounded-md border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-subtle)',
                  }}
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                Stop Loss (optional)
              </label>
              <input
                type="number"
                step="any"
                value={stopLossPrice}
                onChange={(e) => setStopLossPrice(e.target.value)}
                placeholder="₹"
                className="font-mono-tabular w-full rounded-md border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                Target (optional)
              </label>
              <input
                type="number"
                step="any"
                value={targetPrice}
                onChange={(e) => setTargetPrice(e.target.value)}
                placeholder="₹"
                className="font-mono-tabular w-full rounded-md border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </div>
          </div>

          {segment === 'OPTIONS' && (
            <p className="text-[11px] text-[var(--accent-amber-text)]">
              Options support buy to open and sell to close only. Selling to open is blocked.
            </p>
          )}

          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={reduceOnly}
              onChange={(e) => setReduceOnly(e.target.checked)}
            />
            <span>Reduce-only (exit existing position; allowed even when LOCKED)</span>
          </label>

          {summary?.circuitBreaker?.status === 'LOCKED' && summary.circuitBreakerSettings && (
            <LockedBanner
              compact
              state={summary.circuitBreaker}
              settings={summary.circuitBreakerSettings}
              onRequestOverride={() => setOverrideOpen(true)}
            />
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full cursor-pointer rounded-md py-2 text-xs font-bold transition-opacity hover:opacity-90 disabled:opacity-50"
            style={{
              background: side === 'BUY' ? 'var(--green-gradient)' : 'var(--tv-down)',
              color: side === 'BUY' ? 'var(--text-on-accent)' : '#ffffff',
            }}
          >
            {submitting ? 'Submitting...' : `Place Paper ${side} Order`}
          </button>
        </form>

        {/* Tabs Panel */}
        <div
          className="flex min-w-0 flex-col rounded-lg border lg:col-span-8"
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        >
          <div
            className="flex flex-wrap gap-1 border-b px-3 py-2"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {(
              [
                { id: 'positions', label: `Positions (${positions.length})` },
                { id: 'orders', label: `Orders (${orders.length})` },
                { id: 'trades', label: `Trades (${trades.length})` },
                { id: 'ledger', label: `Ledger (${ledger.length})` },
                { id: 'risk_events', label: `Risk Events (${riskEvents.length})` },
                { id: 'signals', label: `Signals (${signals.length})` },
              ] as { id: PaperTab; label: string }[]
            ).map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className="cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors"
                  style={{
                    background: active ? 'var(--green-gradient)' : 'transparent',
                    color: active ? 'var(--text-on-accent)' : 'var(--text-secondary)',
                  }}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="overflow-x-auto p-3">
            {loading ? (
              <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                Loading paper account...
              </div>
            ) : activeTab === 'positions' ? (
              positions.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  No open paper positions.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b text-[11px] text-[var(--text-muted)]" style={{ borderColor: 'var(--border-subtle)' }}>
                      <th className="py-2 pr-3">Symbol</th>
                      <th className="py-2 pr-3">Side</th>
                      <th className="py-2 pr-3 text-right">Qty</th>
                      <th className="py-2 pr-3 text-right">Entry</th>
                      <th className="py-2 pr-3 text-right">LTP</th>
                      <th className="py-2 pr-3 text-right">SL / Target</th>
                      <th className="py-2 pr-3 text-right">Unrealised P&amp;L</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {positions.map((p) => (
                      <tr
                        key={p.id}
                        className="border-b last:border-b-0"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <td className="py-2 pr-3 font-medium text-[var(--text-primary)]">
                          {p.symbol}
                          <div className="text-[10px] text-[var(--text-muted)]">{p.segment}</div>
                        </td>
                        <td
                          className="py-2 pr-3 font-semibold"
                          style={{ color: p.side === 'LONG' ? 'var(--tv-up)' : 'var(--tv-down)' }}
                        >
                          {p.side}
                        </td>
                        <td className="font-mono-tabular py-2 pr-3 text-right">
                          {formatNumberIN(p.quantityUnits)}
                        </td>
                        <td className="font-mono-tabular py-2 pr-3 text-right">
                          {formatINR(p.avgEntryPrice)}
                        </td>
                        <td className="font-mono-tabular py-2 pr-3 text-right">
                          {p.currentPrice === null ? '—' : formatINR(p.currentPrice)}
                        </td>
                        <td className="font-mono-tabular py-2 pr-3 text-right text-[var(--text-secondary)]">
                          {p.stopLossPrice ?? '—'} / {p.targetPrice ?? '—'}
                        </td>
                        <td
                          className="font-mono-tabular py-2 pr-3 text-right font-semibold"
                          style={{ color: pnlColorVar(p.unrealizedPnl) }}
                        >
                          {formatSignedINR(p.unrealizedPnl)}
                        </td>
                        <td className="py-2 text-right">
                          <button
                            type="button"
                            onClick={() => handleClosePosition(p.id)}
                            className="cursor-pointer rounded border px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                            style={{ borderColor: 'var(--border-subtle)' }}
                          >
                            Close
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : activeTab === 'orders' ? (
              orders.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  No paper orders placed yet.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b text-[11px] text-[var(--text-muted)]" style={{ borderColor: 'var(--border-subtle)' }}>
                      <th className="py-2 pr-3">Time (IST)</th>
                      <th className="py-2 pr-3">Symbol</th>
                      <th className="py-2 pr-3">Side / Type</th>
                      <th className="py-2 pr-3 text-right">Lots</th>
                      <th className="py-2 pr-3 text-right">Price</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((o) => (
                      <tr
                        key={o.id}
                        className="border-b last:border-b-0"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <td className="font-mono-tabular py-2 pr-3 whitespace-nowrap text-[var(--text-secondary)]">
                          {formatDateTimeIST(o.createdAtUtc)}
                        </td>
                        <td className="py-2 pr-3 font-medium text-[var(--text-primary)]">
                          {o.symbol}
                        </td>
                        <td className="py-2 pr-3">
                          <span
                            className="font-semibold"
                            style={{ color: o.side === 'BUY' ? 'var(--tv-up)' : 'var(--tv-down)' }}
                          >
                            {o.side}
                          </span>{' '}
                          <span className="text-[var(--text-muted)]">{o.orderType}</span>
                        </td>
                        <td className="font-mono-tabular py-2 pr-3 text-right">{o.quantityLots}</td>
                        <td className="font-mono-tabular py-2 pr-3 text-right">
                          {o.fillPrice
                            ? formatINR(o.fillPrice)
                            : o.limitPrice
                              ? formatINR(o.limitPrice)
                              : o.triggerPrice
                                ? `Trg ${formatINR(o.triggerPrice)}`
                                : 'MKT'}
                        </td>
                        <td className="py-2 pr-3">
                          <span className="font-semibold text-[var(--text-primary)]">
                            {o.status}
                          </span>
                          {o.rejectReason && (
                            <div className="max-w-xs text-[10px] text-[var(--tv-down)]">
                              {o.rejectReason}
                            </div>
                          )}
                        </td>
                        <td className="py-2 text-right">
                          {o.status === 'PENDING' && (
                            <button
                              type="button"
                              onClick={() => handleCancelOrder(o.id)}
                              className="cursor-pointer rounded border px-2 py-0.5 text-[11px] text-[var(--tv-down)] hover:bg-[var(--tv-down-soft)]"
                              style={{ borderColor: 'var(--tv-down)' }}
                            >
                              Cancel
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : activeTab === 'trades' ? (
              trades.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  No executed paper trades yet.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b text-[11px] text-[var(--text-muted)]" style={{ borderColor: 'var(--border-subtle)' }}>
                      <th className="py-2 pr-3">Time (IST)</th>
                      <th className="py-2 pr-3">Symbol</th>
                      <th className="py-2 pr-3">Side</th>
                      <th className="py-2 pr-3 text-right">Qty</th>
                      <th className="py-2 pr-3 text-right">Price</th>
                      <th className="py-2 pr-3 text-right">Gross P&amp;L</th>
                      <th className="py-2 pr-3 text-right">Charges</th>
                      <th className="py-2 text-right">Net P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trades.map((t) => (
                      <tr
                        key={t.id}
                        className="border-b last:border-b-0"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <td className="font-mono-tabular py-2 pr-3 whitespace-nowrap text-[var(--text-secondary)]">
                          {formatDateTimeIST(t.executedAtUtc)}
                        </td>
                        <td className="py-2 pr-3 font-medium text-[var(--text-primary)]">
                          {t.symbol}
                          <div className="text-[10px] text-[var(--text-muted)]">
                            {t.action} · {t.dataSource}
                          </div>
                        </td>
                        <td
                          className="py-2 pr-3 font-semibold"
                          style={{ color: t.side === 'BUY' ? 'var(--tv-up)' : 'var(--tv-down)' }}
                        >
                          {t.side}
                        </td>
                        <td className="font-mono-tabular py-2 pr-3 text-right">
                          {formatNumberIN(t.quantityUnits)}
                        </td>
                        <td className="font-mono-tabular py-2 pr-3 text-right">
                          {formatINR(t.price)}
                        </td>
                        <td
                          className="font-mono-tabular py-2 pr-3 text-right"
                          style={{ color: pnlColorVar(t.grossPnl) }}
                        >
                          {formatSignedINR(t.grossPnl)}
                        </td>
                        <td
                          className="font-mono-tabular py-2 pr-3 text-right text-[var(--text-secondary)]"
                          title={`Brk: ${formatINR(t.brokerage)} | STT: ${formatINR(t.sttCtt)} | Exch: ${formatINR(t.exchangeTxCharge)} | SEBI: ${formatINR(t.sebiTurnoverFee)} | Stamp: ${formatINR(t.stampDuty)} | GST: ${formatINR(t.gst)} | Other: ${formatINR(t.otherCharges)}`}
                        >
                          {formatINR(t.totalCharges)}
                          <div className="text-[9px] text-[var(--text-muted)]">
                            Brk {formatINR(t.brokerage)} · Tax {formatINR(t.totalCharges - t.brokerage)}
                          </div>
                        </td>
                        <td
                          className="font-mono-tabular py-2 text-right font-semibold"
                          style={{ color: pnlColorVar(t.netPnl) }}
                        >
                          {formatSignedINR(t.netPnl)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : activeTab === 'ledger' ? (
              ledger.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  No ledger entries yet.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b text-[11px] text-[var(--text-muted)]" style={{ borderColor: 'var(--border-subtle)' }}>
                      <th className="py-2 pr-3">Time (IST)</th>
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3">Description</th>
                      <th className="py-2 pr-3 text-right">Amount</th>
                      <th className="py-2 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.map((l) => (
                      <tr
                        key={l.id}
                        className="border-b last:border-b-0"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <td className="font-mono-tabular py-2 pr-3 whitespace-nowrap text-[var(--text-secondary)]">
                          {formatDateTimeIST(l.timestampUtc)}
                        </td>
                        <td className="py-2 pr-3 font-mono-tabular text-[11px] font-semibold text-[var(--text-primary)]">
                          {l.entryType}
                        </td>
                        <td className="py-2 pr-3 text-[var(--text-secondary)]">{l.description}</td>
                        <td
                          className="font-mono-tabular py-2 pr-3 text-right font-semibold"
                          style={{ color: pnlColorVar(l.amount) }}
                        >
                          {formatSignedINR(l.amount)}
                        </td>
                        <td className="font-mono-tabular py-2 text-right text-[var(--text-primary)]">
                          {formatINR(l.balanceAfter)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : activeTab === 'risk_events' ? (
              riskEvents.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  No immutable risk events recorded yet.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b text-[11px] text-[var(--text-muted)]" style={{ borderColor: 'var(--border-subtle)' }}>
                      <th className="py-2 pr-3">Time (IST)</th>
                      <th className="py-2 pr-3">Event</th>
                      <th className="py-2 pr-3">Reason / Details</th>
                      <th className="py-2 pr-3 text-right">P&amp;L at Event</th>
                      <th className="py-2 text-right">Streak</th>
                    </tr>
                  </thead>
                  <tbody>
                    {riskEvents.map((ev) => {
                      const isAlert =
                        ev.eventType === 'LOCK' ||
                        ev.eventType === 'OVERRIDE' ||
                        ev.eventType === 'KILL_SWITCH' ||
                        ev.eventType === 'MAX_DAILY_LOSS';
                      return (
                        <tr
                          key={ev.id}
                          className="border-b last:border-b-0"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <td className="font-mono-tabular py-2 pr-3 whitespace-nowrap text-[var(--text-secondary)]">
                            {formatDateTimeIST(ev.createdAtUtc, { includeSeconds: true })}
                          </td>
                          <td
                            className="py-2 pr-3 font-mono-tabular text-[11px] font-bold"
                            style={{
                              color: isAlert
                                ? 'var(--tv-down)'
                                : ev.eventType === 'AUTO_UNLOCK'
                                  ? 'var(--tv-up)'
                                  : 'var(--text-primary)',
                            }}
                          >
                            {ev.eventType}
                          </td>
                          <td className="py-2 pr-3 text-[var(--text-secondary)]">{ev.message}</td>
                          <td
                            className="font-mono-tabular py-2 pr-3 text-right font-semibold"
                            style={{
                              color:
                                typeof ev.pnlAtEvent === 'number'
                                  ? pnlColorVar(ev.pnlAtEvent)
                                  : 'var(--text-muted)',
                            }}
                          >
                            {typeof ev.pnlAtEvent === 'number' ? formatSignedINR(ev.pnlAtEvent) : '—'}
                          </td>
                          <td className="font-mono-tabular py-2 text-right text-[var(--text-primary)]">
                            {ev.streakCount ?? 0}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )
            ) : signals.length === 0 ? (
              <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                No strategy signals recorded yet. When Auto trading is OFF, signals are stored here without placing orders.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b text-[11px] text-[var(--text-muted)]" style={{ borderColor: 'var(--border-subtle)' }}>
                    <th className="py-2 pr-3">Time (IST)</th>
                    <th className="py-2 pr-3">Strategy</th>
                    <th className="py-2 pr-3">Symbol</th>
                    <th className="py-2 pr-3">Side</th>
                    <th className="py-2 pr-3 text-right">Lots</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {signals.map((sig) => (
                    <tr
                      key={sig.id}
                      className="border-b last:border-b-0"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <td className="font-mono-tabular py-2 pr-3 whitespace-nowrap text-[var(--text-secondary)]">
                        {formatDateTimeIST(sig.createdAtUtc)}
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-[var(--text-primary)]">
                        {sig.strategyName}
                      </td>
                      <td className="py-2 pr-3 font-medium text-[var(--text-primary)]">
                        {sig.symbol}
                      </td>
                      <td
                        className="py-2 pr-3 font-semibold"
                        style={{ color: sig.side === 'BUY' ? 'var(--tv-up)' : 'var(--tv-down)' }}
                      >
                        {sig.side}
                      </td>
                      <td className="font-mono-tabular py-2 pr-3 text-right">
                        {sig.quantityLots}
                      </td>
                      <td className="py-2">
                        <span className="font-mono text-[11px] font-semibold text-[var(--text-primary)]">
                          {sig.status}
                        </span>
                        {sig.reason && (
                          <div className="text-[10px] text-[var(--text-muted)]">{sig.reason}</div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {/* Reset Account Confirmation Modal */}
      {resetOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div
            role="dialog"
            aria-label="Reset paper account"
            className="w-full max-w-md space-y-4 rounded-lg border p-5 shadow-2xl"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          >
            <h3 className="text-base font-semibold text-[var(--text-primary)]">
              Reset Paper Account?
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              This archives your current paper account (orders, positions, trades, and ledger) and
              starts a fresh account.
            </p>
            <div>
              <label className="mb-1 block text-xs text-[var(--text-muted)]">
                New Starting Capital (₹)
              </label>
              <input
                type="number"
                min={1000}
                step={1000}
                value={resetCapital}
                onChange={(e) => setResetCapital(e.target.value)}
                className="font-mono-tabular w-full rounded-md border px-3 py-2 text-sm text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetOpen(false)}
                className="cursor-pointer rounded-md border px-3 py-1.5 text-xs text-[var(--text-secondary)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleResetConfirm}
                className="cursor-pointer rounded-md px-3 py-1.5 text-xs font-semibold"
                style={{ background: 'var(--green-gradient)', color: 'var(--text-on-accent)' }}
              >
                Archive &amp; Start Fresh
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Kill Switch Confirmation Modal */}
      {killConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div
            role="dialog"
            aria-label="Activate Kill Switch"
            className="w-full max-w-md space-y-4 rounded-lg border p-5 shadow-2xl"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--tv-down)' }}
          >
            <h3 className="text-base font-semibold text-[var(--tv-down)]">
              Activate Global Kill Switch?
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              All pending paper orders will be cancelled, all open positions will be closed, and new
              paper orders will be blocked until you manually clear the kill switch.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setKillConfirmOpen(false)}
                className="cursor-pointer rounded-md border px-3 py-1.5 text-xs text-[var(--text-secondary)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleKillSwitch}
                className="cursor-pointer rounded-md px-3 py-1.5 text-xs font-bold text-white"
                style={{ backgroundColor: 'var(--tv-down)' }}
              >
                Activate Kill Switch
              </button>
            </div>
          </div>
        </div>
      )}

      {summary?.circuitBreaker && summary.circuitBreakerSettings && (
        <OverrideRiskModal
          open={overrideOpen}
          onClose={() => setOverrideOpen(false)}
          state={summary.circuitBreaker}
          settings={summary.circuitBreakerSettings}
          todayPnl={summary.todayPnl}
          onConfirmOverride={handleConfirmOverride}
        />
      )}
    </div>
  );
}
