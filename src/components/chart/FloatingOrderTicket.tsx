import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { Instrument } from '../../shared/types.ts';
import type {
  CircuitBreakerSettings,
  CircuitBreakerState,
  OrderSide,
  OrderType,
  TradeSegment,
} from '../../shared/paperTypes.ts';
import { formatINR } from '../../shared/format.ts';
import { api } from '../../lib/api.ts';
import { LockedBanner } from '../paper/LockedBanner.tsx';

interface FloatingOrderTicketProps {
  open: boolean;
  onClose: () => void;
  instrument: Instrument;
  lastPrice: number | null;
  onOrderPlaced?: () => void;
  circuitBreaker?: CircuitBreakerState | null;
  circuitBreakerSettings?: CircuitBreakerSettings | null;
  onRequestOverride?: () => void;
}

export function FloatingOrderTicket({
  open,
  onClose,
  instrument,
  lastPrice,
  onOrderPlaced,
  circuitBreaker,
  circuitBreakerSettings,
  onRequestOverride,
}: FloatingOrderTicketProps) {
  const [side, setSide] = useState<OrderSide>('BUY');
  const [orderType, setOrderType] = useState<OrderType>('MARKET');
  const [segment, setSegment] = useState<TradeSegment>(
    instrument.instrumentType === 'FUTURES' ? 'FUTURES' : 'EQUITY_INTRADAY'
  );
  const [quantityLots, setQuantityLots] = useState('1');
  const [limitPrice, setLimitPrice] = useState('');
  const [triggerPrice, setTriggerPrice] = useState('');
  const [stopLossPrice, setStopLossPrice] = useState('');
  const [targetPrice, setTargetPrice] = useState('');
  const [reduceOnly, setReduceOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setSegment(instrument.instrumentType === 'FUTURES' ? 'FUTURES' : 'EQUITY_INTRADAY');
    if (lastPrice && !limitPrice) {
      setLimitPrice(lastPrice.toFixed(2));
    }
  }, [instrument.token, instrument.instrumentType, lastPrice, limitPrice]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.placePaperOrder({
        token: instrument.token,
        exchange: instrument.exchange,
        symbol: instrument.symbol,
        instrumentType: instrument.instrumentType,
        segment,
        side,
        orderType,
        quantityLots: Number(quantityLots) || 1,
        lotSize: instrument.lotSize || 1,
        tickSize: instrument.tickSize || 0.05,
        limitPrice: orderType === 'LIMIT' ? Number(limitPrice) || null : null,
        triggerPrice: orderType === 'STOP_LOSS' ? Number(triggerPrice) || null : null,
        stopLossPrice: stopLossPrice.trim() ? Number(stopLossPrice) : null,
        targetPrice: targetPrice.trim() ? Number(targetPrice) : null,
        referencePrice: lastPrice,
        reduceOnly,
        origin: 'MANUAL',
      });
      setFeedback({
        ok: true,
        text: `${res.order.status}: ${res.order.side} ${res.order.quantityLots} lot(s)${res.order.fillPrice ? ` @ ${formatINR(res.order.fillPrice)}` : ''}`,
      });
      onOrderPlaced?.();
    } catch (err) {
      setFeedback({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-label="Paper order ticket"
      className="fixed right-4 top-14 w-72 rounded-lg border p-3.5 shadow-2xl"
      style={{
        zIndex: 1050,
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-subtle)',
        color: 'var(--text-primary)',
      }}
    >
      <div className="mb-2.5 flex items-center justify-between">
        <div>
          <div className="text-xs font-semibold text-[var(--text-primary)]">
            Paper Trade · {instrument.symbol}
          </div>
          <div className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
            {instrument.exchange} · LTP: {lastPrice !== null ? formatINR(lastPrice) : '—'}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close order ticket"
          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-2.5 text-xs">
        {circuitBreaker?.status === 'LOCKED' &&
          circuitBreakerSettings &&
          onRequestOverride && (
            <LockedBanner
              compact
              state={circuitBreaker}
              settings={circuitBreakerSettings}
              onRequestOverride={onRequestOverride}
            />
          )}

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setSide('BUY')}
            className="cursor-pointer rounded py-1.5 font-bold"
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
            className="cursor-pointer rounded py-1.5 font-bold"
            style={{
              backgroundColor: side === 'SELL' ? 'var(--tv-down)' : 'var(--bg-elevated)',
              color: side === 'SELL' ? '#ffffff' : 'var(--text-secondary)',
            }}
          >
            SELL
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <select
            value={segment}
            onChange={(e) => setSegment(e.target.value as TradeSegment)}
            className="rounded border px-2 py-1 text-[11px] outline-none"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
          >
            <option value="EQUITY_INTRADAY">Eq Intraday</option>
            <option value="EQUITY_DELIVERY">Eq Delivery</option>
            <option value="FUTURES">Futures</option>
            <option value="OPTIONS">Options</option>
          </select>
          <select
            value={orderType}
            onChange={(e) => setOrderType(e.target.value as OrderType)}
            className="rounded border px-2 py-1 text-[11px] outline-none"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
          >
            <option value="MARKET">MARKET</option>
            <option value="LIMIT">LIMIT</option>
            <option value="STOP_LOSS">STOP LOSS</option>
          </select>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-0.5 block text-[10px] text-[var(--text-muted)]">Lots</label>
            <input
              type="number"
              min={1}
              step={1}
              value={quantityLots}
              onChange={(e) => setQuantityLots(e.target.value)}
              className="font-mono-tabular w-full rounded border px-2 py-1 outline-none"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
            />
          </div>
          {orderType === 'LIMIT' && (
            <div>
              <label className="mb-0.5 block text-[10px] text-[var(--text-muted)]">Limit (₹)</label>
              <input
                type="number"
                step="any"
                value={limitPrice}
                onChange={(e) => setLimitPrice(e.target.value)}
                className="font-mono-tabular w-full rounded border px-2 py-1 outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </div>
          )}
          {orderType === 'STOP_LOSS' && (
            <div>
              <label className="mb-0.5 block text-[10px] text-[var(--text-muted)]">
                Trigger (₹)
              </label>
              <input
                type="number"
                step="any"
                value={triggerPrice}
                onChange={(e) => setTriggerPrice(e.target.value)}
                className="font-mono-tabular w-full rounded border px-2 py-1 outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-0.5 block text-[10px] text-[var(--text-muted)]">SL (opt)</label>
            <input
              type="number"
              step="any"
              value={stopLossPrice}
              onChange={(e) => setStopLossPrice(e.target.value)}
              className="font-mono-tabular w-full rounded border px-2 py-1 outline-none"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
            />
          </div>
          <div>
            <label className="mb-0.5 block text-[10px] text-[var(--text-muted)]">Target (opt)</label>
            <input
              type="number"
              step="any"
              value={targetPrice}
              onChange={(e) => setTargetPrice(e.target.value)}
              className="font-mono-tabular w-full rounded border px-2 py-1 outline-none"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
            />
          </div>
        </div>

        <label className="flex cursor-pointer items-center gap-1.5 text-[10px] text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={reduceOnly}
            onChange={(e) => setReduceOnly(e.target.checked)}
          />
          <span>Reduce-only (exit allowed when locked)</span>
        </label>

        {feedback && (
          <div
            className="rounded border px-2 py-1.5 text-[11px]"
            style={{
              backgroundColor: feedback.ok ? 'var(--accent-green-soft)' : 'var(--tv-down-soft)',
              borderColor: feedback.ok ? 'var(--accent-green)' : 'var(--tv-down)',
              color: feedback.ok ? 'var(--accent-green-text)' : 'var(--tv-down)',
            }}
          >
            {feedback.text}
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full cursor-pointer rounded py-1.5 font-bold transition-opacity hover:opacity-90 disabled:opacity-50"
          style={{
            background: side === 'BUY' ? 'var(--green-gradient)' : 'var(--tv-down)',
            color: side === 'BUY' ? 'var(--text-on-accent)' : '#ffffff',
          }}
        >
          {busy ? 'Sending...' : `Submit Paper ${side}`}
        </button>

        <div className="text-center text-[10px] text-[var(--text-muted)]">
          Paper simulation · Not real trades
        </div>
      </form>
    </div>,
    document.body
  );
}
